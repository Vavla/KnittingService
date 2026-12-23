import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

const base = process.env.BROWSER_TEST_URL;
if (!base) throw new Error('Укажите BROWSER_TEST_URL отдельного запущенного тестового сервиса.');
const url = base.replace(/\/$/, '');
const login = `BrowserUser${randomUUID().replaceAll('-', '').slice(0, 12)}@`;
const password = 'BrowserPass123@';
const sample = await readFile(new URL('../examples/Тюльпан.png', import.meta.url));
const contrasting = await sharp({
  create: { width: 20, height: 10, channels: 3, background: '#FFFFFF' },
})
  .composite([
    {
      input: Buffer.from(
        '<svg width="10" height="10"><rect width="10" height="10" fill="black"/></svg>',
      ),
      left: 0,
      top: 0,
    },
  ])
  .png()
  .toBuffer();
const screenshots = process.env.BROWSER_SCREENSHOT_DIR;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
    viewport: { width: 1440, height: 1000 },
  });
  // Exercise ordinary browser downloads first, then inject the OS picker boundary.
  await context.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  const nav = page.getByRole('navigation', { name: 'Разделы сервиса' });
  const historyNav = nav.getByRole('button', { name: 'История', exact: true });
  const constructorNav = nav.getByRole('button', { name: 'Конструктор', exact: true });
  const modal = page.getByRole('dialog');
  const historyPanel = page.locator('#history-panel');
  const waitText = async (text) => page.getByText(text, { exact: true }).waitFor();
  const screenshot = async (name) => {
    if (!screenshots) return;
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(screenshots, name), fullPage: true });
  };
  const visiblePattern = async (width, height) => {
    await page.locator('#pattern-preview').waitFor({ state: 'visible' });
    await page.waitForFunction(
      ({ width, height }) => {
        const image = document.querySelector('#pattern-preview');
        return image?.naturalWidth === width && image?.naturalHeight === height;
      },
      { width, height },
    );
  };
  const upload = async (name, buffer) => {
    await page.locator('#file').setInputFiles({
      name,
      mimeType: /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'image/png',
      buffer,
    });
    await waitText('Изображение загружено и прошло проверку.');
  };
  const loginForm = async (name, pass) => {
    await modal.locator('#login').fill(name);
    await modal.locator('#password').fill(pass);
  };
  const assertNoHorizontalOverflow = async () => {
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  };

  const sourceTag = encodeURIComponent(process.env.BROWSER_LINK_SOURCE || 'example.org');
  await page.goto(url + '/?utm_source=' + sourceTag + '#constructor', { waitUntil: 'networkidle' });
  assert.equal(page.url(), url + '/#constructor');
  await waitText('Предпросмотр доступен без входа');
  await screenshot('01-initial.png');
  assert.equal((await context.request.get(url + '/api/history')).status(), 401);
  await historyNav.click();
  await modal.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  assert.match(
    await modal.locator('#auth-description').textContent(),
    /просматривать сохранённые схемы/,
  );
  assert.equal(await historyPanel.count(), 0);
  await modal.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await modal.getByRole('heading', { name: 'Регистрация' }).waitFor();
  await screenshot('03-registration.png');
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal(await page.getByRole('heading', { name: 'Конструктор схем' }).isVisible(), true);

  await page
    .locator('#file')
    .setInputFiles({ name: 'bad name.png', mimeType: 'image/png', buffer: sample });
  await page.locator('#error').waitFor();
  assert.match(await page.locator('#error').textContent(), /Имя файла/);
  await upload('Тюльпан.png', sample);
  await page.locator('#generate').click();
  await visiblePattern(36, 40);
  assert.equal(await page.locator('.legend-item').count(), 8);
  await page.waitForFunction(() => document.querySelector('#zoom-value')?.textContent === '10×');
  await screenshot('02-constructor.png');
  const originalSrc = await page.locator('#pattern-preview').getAttribute('src');
  await page.evaluate(() => { window.location.hash = '#constructor?utm_source=news'; });
  await page.waitForFunction(() => window.location.hash === '#constructor');
  assert.equal(await page.locator('#pattern-preview').getAttribute('src'), originalSrc);
  await page.locator('.grid-switch').click();
  assert.equal(await page.locator('.cell-grid').count(), 0);
  await page.locator('.grid-switch').click();
  assert.equal(await page.locator('.cell-grid').count(), 1);
  await page.getByRole('button', { name: 'Уменьшить масштаб' }).click();
  assert.equal(await page.locator('#zoom-value').textContent(), '9×');
  assert.equal(
    await page.locator('#pattern-preview').evaluate((image) => image.getBoundingClientRect().width),
    324,
  );
  assert.equal(await page.locator('#pattern-preview').getAttribute('src'), originalSrc);
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  assert.equal(await page.locator('#zoom-value').textContent(), '10×');
  assert.notEqual(
    await page
      .locator('.swatch')
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor),
    'rgba(0, 0, 0, 0)',
  );

  // Invalid replacement and invalid parameters retain the last valid source and result.
  await page
    .locator('#file')
    .setInputFiles({ name: 'invalid name.png', mimeType: 'image/png', buffer: sample });
  await page.locator('#error').waitFor();
  assert.match(await page.locator('#error').textContent(), /Имя файла/);
  assert.equal(await page.locator('#pattern-preview').getAttribute('src'), originalSrc);
  await page.locator('#width').fill('9');
  await page.locator('#generate').click();
  await page.locator('#error').waitFor();
  assert.match(await page.locator('#error').textContent(), /от 10 до 2500 клеток/);
  assert.equal(await page.locator('#pattern-preview').getAttribute('src'), originalSrc);
  await page.locator('#width').fill('36');

  // UIF_009: a new tab inherits sessionStorage from its opener but owns a
  // separate image. Reload only that tab and replay its old header.
  const [second] = await Promise.all([
    context.waitForEvent('page'),
    page.evaluate(() => { window.open('/', '_blank'); }),
  ]);
  await second.locator('#choose-file:enabled').waitFor();
  await second.locator('#file').setInputFiles({ name: 'Другая.png', mimeType: 'image/png', buffer: contrasting });
  const built = second.waitForResponse((r) => r.url().endsWith('/api/patterns'));
  await second.locator('#generate:enabled').click();
  const otherPattern = await (await built).json();
  await second.locator('#pattern-preview').waitFor();
  const previousPage = await second.evaluate(() => sessionStorage.getItem('knitting.page'));
  assert.notEqual(previousPage, await page.evaluate(() => sessionStorage.getItem('knitting.page')));
  const oldCookies = await context.cookies();
  const replay = () => context.request.get(url + otherPattern.preview_url, {
    headers: { 'X-Workspace-Id': previousPage, Cookie: oldCookies.map(c => c.name + '=' + c.value).join('; ') },
  });
  assert.equal((await replay()).status(), 200);
  await second.reload({ waitUntil: 'networkidle' });
  await second.locator('#choose-file:enabled').waitFor();
  assert.equal(await second.locator('#pattern-preview').count(), 0);
  assert.equal((await replay()).status(), 404);
  await second.close();
  await page.bringToFront();
  await page.locator('#width').fill('37');
  const unavailable = (route) => route.fulfill({ status: 503, json: { message: 'Временный сбой.' } });
  await page.route('**/api/patterns/*/preview', unavailable, { times: 1 });
  await page.locator('#generate').click();
  await waitText('Не удалось загрузить предпросмотр схемы.');
  await page.getByRole('button', { name: 'Повторить загрузку' }).click();
  await visiblePattern(37, 40);
  await page.locator('#width').fill('36');
  await page.locator('#generate').click();
  await visiblePattern(36, 40);

  // The guest may inspect the result, but a full PNG requires authorization.
  await page.locator('#download').click();
  await modal.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  assert.match(await modal.locator('#auth-description').textContent(), /скачать и сохранить/);
  await screenshot('04-login.png');
  await loginForm('short', password);
  await modal.locator('#login-button').click();
  await modal.locator('#auth-error').waitFor();
  assert.match(await modal.locator('#auth-error').textContent(), /Логин/);
  await modal.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await loginForm(login, password);
  await modal.getByRole('button', { name: 'Показать пароль' }).click();
  assert.equal(await modal.locator('#password').getAttribute('type'), 'text');
  await modal.getByRole('button', { name: 'Скрыть пароль' }).click();
  await modal.locator('#register-button').click();
  await modal.getByRole('heading', { name: 'Скачать схему' }).waitFor();
  const afterRegister = (await (await context.request.get(url + '/api/history')).json()).items;
  assert.equal(afterRegister.length, 1);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  assert.equal((await (await context.request.get(url + '/api/history')).json()).items.length, 1);
  await page.locator('#download').click();
  assert.equal(await page.locator('#export-format').inputValue(), 'original');
  assert.equal(await page.locator('#export-dimensions').textContent(), '36 × 88 px');
  await page.locator('#export-format').selectOption('grid');
  await page.locator('#export-cell-size').fill('129');
  assert.equal(await page.locator('#confirm-export').isEnabled(), false);
  await page.locator('#export-cell-size').fill('12');
  const gridDimensions = (await page.locator('#export-dimensions').textContent()).match(/(\d+) × (\d+)/).slice(1).map(Number);
  await screenshot('03b-export.png');
  const downloadEvent = page.waitForEvent('download');
  await page.locator('#confirm-export').click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), 'Тюльпан_схема_сетка.png');
  const gridDownloaded = await readFile(await download.path());
  const gridMetadata = await sharp(gridDownloaded).metadata();
  assert.deepEqual([gridMetadata.width, gridMetadata.height], gridDimensions);
  assert.equal(gridMetadata.format, 'png');
  if (screenshots) await writeFile(join(screenshots, 'exported-grid.png'), gridDownloaded);
  await waitText('Файл передан браузеру для сохранения. Схема доступна в истории.');
  assert.equal(await page.locator('#account-status').textContent(), login);
  await visiblePattern(36, 40);

  // History is loaded only after login; details and repeat downloads work.
  await historyNav.click();
  await historyPanel.locator('.history-item').first().waitFor();
  assert.equal(await historyPanel.locator('.history-item').count(), 1);
  const historyBody = await (await context.request.get(url + '/api/history')).json();
  const firstId = historyBody.items[0].id;
  const originalResponse = await context.request.get(url + '/api/history/' + firstId + '/download');
  assert.equal(originalResponse.status(), 200);
  const downloaded = await originalResponse.body();
  const metadata = await sharp(downloaded).metadata();
  assert.equal(metadata.width, 36);
  assert.equal(metadata.height, 40 + historyBody.items[0].legend_height);
  // The center of the first cell is unchanged; its boundary has a visible grid line.
  const originalPixel = await sharp(downloaded).extract({ left: 0, top: 0, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  const gridCenter = await sharp(gridDownloaded).extract({ left: 60, top: 96, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  const gridLine = await sharp(gridDownloaded).extract({ left: 54, top: 90, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual(gridCenter, originalPixel);
  assert.notDeepEqual(gridLine, originalPixel);
  const rgbOriginal = await sharp(downloaded).removeAlpha().raw().toBuffer();
  const rgbGrid = await sharp(gridDownloaded).removeAlpha().raw().toBuffer();
  for (let y = 0; y < 40; y++) for (let x = 0; x < 36; x++) {
    const offset = (y * 36 + x) * 3;
    const center = ((96 + 12 * y) * gridMetadata.width + 60 + 12 * x) * 3;
    assert.equal(rgbGrid.readUIntBE(center, 3), rgbOriginal.readUIntBE(offset, 3));
  }
  for (const [i, hex] of historyBody.items[0].legend.entries()) {
    const offset = ((652 + 30 * Math.floor(i / 3)) * gridMetadata.width + 35 + (i % 3) * 150) * 3;
    assert.equal(rgbGrid.readUIntBE(offset, 3), Number.parseInt(hex.slice(1), 16));
  }
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.history-thumbnail img')].every(
      (image) => image.complete && image.naturalWidth > 0,
    ),
  );
  await screenshot('05-history.png');
  await page.route('**/api/history/*/preview', unavailable, { times: 1 });
  await page.route('**/api/history/*/original', unavailable, { times: 1 });
  await historyPanel.getByRole('button', { name: 'Просмотреть' }).click();
  await page.locator('#history-detail').waitFor();
  await waitText('Не удалось загрузить схему.');
  await page.locator('.detail-preview .image-retry button').click();
  await page.locator('.detail-original .image-retry button').click();
  await page.waitForFunction(
    () =>
      document.querySelector('#history-original')?.naturalWidth === 360 &&
      document.querySelector('#history-preview')?.naturalWidth === 36,
  );
  await screenshot('06-history-detail.png');
  await page.locator('#history-download').click();
  await page.locator('#export-format').selectOption('original');
  const repeatEvent = page.waitForEvent('download');
  await page.locator('#confirm-export').click();
  const again = await repeatEvent;
  assert.equal(again.suggestedFilename(), 'Тюльпан_схема.png');
  assert.deepEqual(await readFile(await again.path()), downloaded);
  await page.locator('#history-download').click();
  await page.locator('#export-format').selectOption('grid');
  await page.locator('#export-cell-size').fill('20');
  const enlargedDimensions = (await page.locator('#export-dimensions').textContent()).match(/(\d+) × (\d+)/).slice(1).map(Number);
  const enlargedEvent = page.waitForEvent('download');
  await page.locator('#confirm-export').click();
  const enlargedImage = await sharp(await readFile(await (await enlargedEvent).path())).metadata();
  assert.deepEqual([enlargedImage.width, enlargedImage.height], enlargedDimensions);
  assert.ok(enlargedImage.width > gridMetadata.width);
  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value: async ({ suggestedName }) => {
        if (!navigator.userActivation.isActive) throw new Error('No user activation');
        if (!window.testMode) throw new DOMException('Cancel', 'AbortError');
        window.fileName = suggestedName;
        return { createWritable: async () => ({
          write: async (blob) => {
            if (window.testMode === 'error') throw new Error('Disk full');
            window.resultBytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
          },
          close: async () => { window.closedFile = true; },
          abort: async () => { window.abortedFile = true; },
        }) };
      },
    });
  });
  const nativeSave = async () => {
    await page.locator('#history-download').click();
    assert.equal(await page.locator('#choose-folder').isChecked(), true);
    await page.locator('#confirm-export').click();
  };
  await nativeSave();
  await waitText('Сохранение отменено.');
  assert.equal(await page.evaluate(() => window.fileName), undefined);
  await page.evaluate(() => { window.testMode = 'error'; });
  await nativeSave();
  await page.getByText(/Не удалось записать PNG/).waitFor();
  assert.equal(await page.evaluate(() => window.abortedFile && !window.closedFile), true);
  await page.evaluate(() => { window.testMode = 'save'; });
  await nativeSave();
  await waitText('Файл PNG сохранён.');
  assert.equal(await page.evaluate(() => window.fileName), 'Тюльпан_схема.png');
  assert.equal(await page.evaluate(() => window.closedFile), true);
  assert.deepEqual(Buffer.from(await page.evaluate(() => window.resultBytes)), downloaded);
  await page.evaluate(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true });
  });
  await page.getByRole('button', { name: 'К истории' }).click();
  assert.equal(await historyPanel.locator('.history-item').count(), 1);
  await historyPanel.getByRole('button', { name: 'Скачать PNG' }).first().click();
  await page.locator('#export-format').selectOption('custom');
  await page.locator('#export-width').fill('200');
  assert.equal(await page.locator('#confirm-export').isEnabled(), false);
  await page.locator('#export-width').fill('1000');
  await page.locator('#export-height').fill('1200');
  await screenshot('06b-custom.png');
  const customEvent = page.waitForEvent('download');
  await page.locator('#confirm-export').click();
  const custom = await readFile(await (await customEvent).path());
  const exact = await sharp(custom).metadata();
  assert.deepEqual([exact.width, exact.height], [1000, 1200]);
  if (screenshots) await writeFile(join(screenshots, 'custom-grid.png'), custom);
  await constructorNav.click();
  await visiblePattern(36, 40);

  // The selected image, parameters and preview survive switching SPA pages.
  for (const viewportWidth of [320, 768, 1280]) {
    await page.setViewportSize({ width: viewportWidth, height: 800 });
    await assertNoHorizontalOverflow();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot('07-mobile.png');
  await page.setViewportSize({ width: 320, height: 700 });
  await page.locator('#download').click();
  await page.locator('#export-format').selectOption('custom');
  assert.equal(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 844 });
  // Both halves of the JPEG would disappear with a fixed threshold of 128.
  const pale = await sharp(contrasting).linear(0.22, 176).jpeg({ quality: 95 }).toBuffer();
  await upload('Черно-белый.jpg', pale);
  await page.locator('#pattern-preview').waitFor({ state: 'hidden' });
  await page.locator('#width').fill('10');
  await page.locator('#height').fill('10');
  await page.locator('#technique').selectOption('filet');
  const stages = [];
  await page.route('**/api/patterns/*/preview', (route) => {
    stages.push('preview');
    return route.continue();
  }, { times: 1 });
  await page.route('**/api/patterns/*/save', (route) => {
    stages.push('save');
    return unavailable(route);
  }, { times: 1 });
  await page.locator('#generate').click();
  await visiblePattern(10, 10);
  await page.getByRole('button', { name: 'Повторить сохранение' }).click();
  assert.deepEqual(stages, ['preview', 'save']);
  await waitText('Схема сформирована и сохранена в истории.');
  const visibleCells = await page.locator('#pattern-preview').evaluate((image) => {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
  });
  assert.deepEqual((await page.locator('.legend-text strong').allTextContents()).sort(), [
    '#000000',
    '#FFFFFF',
  ]);
  await assertNoHorizontalOverflow();
  await page.locator('#download').click();
  await page.locator('#export-format').selectOption('custom');
  await page.locator('#export-width').fill('768');
  await page.locator('#export-height').fill('900');
  const filetEvent = page.waitForEvent('download');
  await page.locator('#confirm-export').click();
  const filetPng = await readFile(await (await filetEvent).path());
  const filetInfo = await sharp(filetPng).metadata();
  assert.deepEqual([filetInfo.width, filetInfo.height], [768, 900]);
  const saved = (await (await context.request.get(url + '/api/history')).json()).items;
  const filet = saved.find((row) => row.method_knitting === 'filet');
  assert.equal(filet.algorithm_version, '5');
  assert.equal(filet.legend_height, 40);
  const fileUrl = url + '/api/history/' + filet.id;
  const original = await (await context.request.get(fileUrl + '/download')).body();
  const preview = await (await context.request.get(fileUrl + '/preview')).body();
  const cells = await sharp(original).removeAlpha().raw().toBuffer();
  const historyCells = await sharp(preview).removeAlpha().raw().toBuffer();
  assert.equal(cells.length, 10 * 50 * 3);
  assert.deepEqual(cells.subarray(0, 300), historyCells);
  const gridPixels = await sharp(filetPng).removeAlpha().raw().toBuffer();
  const visiblePixels = Buffer.from(visibleCells);
  // The 768×900 canvas fits 68 px per cell. Its top-left cell starts at (56, 91).
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
    const index = y * 10 + x;
    const color = cells.readUIntBE(index * 3, 3);
    const center = ((125 + y * 68) * 768 + 90 + x * 68) * 3;
    assert.equal(gridPixels.readUIntBE(center, 3), color);
    assert.equal(visiblePixels.readUIntBE(index * 4, 3), color);
    assert.ok(color === 0 || color === 0xffffff);
    if (y >= 3 && y <= 6) assert.equal(color, x < 5 ? 0 : 0xffffff);
    if (y <= 1 || y >= 8) assert.equal(color, 0xffffff);
  }
  if (screenshots) await writeFile(join(screenshots, 'filet-grid.png'), filetPng);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await historyNav.click();
  await page.waitForFunction(
    () => document.querySelectorAll('#history-panel .history-item').length === 2,
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(
    () => document.querySelectorAll('#history-panel .history-item').length === 2,
  );
  await constructorNav.click();
  assert.equal(await page.locator('#pattern-preview').count(), 0);
  const parallelHistory = await context.newPage();
  await parallelHistory.goto(url + '/#history');
  await parallelHistory.locator('#history-list').waitFor();
  await page.bringToFront();
  await page.locator('#logout').click();
  await waitText('Вы вышли из учётной записи.');
  await parallelHistory.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  assert.equal(await parallelHistory.locator('#history-list').count(), 0);
  assert.equal(await page.locator('#account-status').textContent(), 'Гость');
  assert.equal((await context.request.get(url + '/api/history')).status(), 401);

  // Login prompted by History opens History automatically, not the constructor.
  await historyNav.click();
  await modal.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  await loginForm(login, 'IncorrectPass123@');
  await modal.locator('#login-button').click();
  await modal.locator('#auth-error').waitFor();
  assert.match(await modal.locator('#auth-error').textContent(), /Неверный логин или пароль/);
  await loginForm(login, password);
  await modal.locator('#login-button').click();
  await parallelHistory.locator('#history-list').waitFor();
  await parallelHistory.close();
  await page.bringToFront();
  await page.waitForFunction(
    () => document.querySelectorAll('#history-panel .history-item').length === 2,
  );
  // Session invalidation is rechecked by the server on protected actions.
  await context.clearCookies();
  await historyPanel.getByRole('button', { name: 'Просмотреть' }).first().click();
  await modal.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  assert.equal(await historyPanel.count(), 0);
  await modal.getByRole('button', { name: 'Закрыть' }).click();

  await page.goto(url + '/?utm_source=' + sourceTag + '&utm_medium=referral#history', { waitUntil: 'networkidle' });
  assert.equal(page.url(), url + '/#history');
  await modal.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  assert.equal(await historyPanel.count(), 0);
  await modal.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await loginForm(login + 'Other', password);
  await modal.locator('#register-button').click();
  await waitText('Сохранённых схем пока нет');
  assert.equal((await context.request.get(url + '/api/history/' + firstId)).status(), 404);
  assert.equal(
    (await context.request.get(url + '/api/history/' + firstId + '/download')).status(),
    404,
  );
  for (const viewportWidth of [320, 768, 1280]) {
    await page.setViewportSize({ width: viewportWidth, height: 800 });
    await assertNoHorizontalOverflow();
  }
  // Revoked temporary cookies cannot leave a usable stale constructor.
  await constructorNav.click();
  await context.clearCookies();
  await page
    .locator('#file')
    .setInputFiles({ name: 'Тюльпан.png', mimeType: 'image/png', buffer: sample });
  await page.locator('#error').waitFor();
  assert.match(await page.locator('#error').textContent(), /Сеанс работы с изображением завершён/);
  await page.getByRole('button', { name: 'Повторить подключение' }).click();
  await waitText('Предпросмотр доступен без входа');
  assert.equal(await page.locator('#account-status').textContent(), 'Гость');
  await upload('Тюльпан.png', sample);
  assert.equal(await page.locator('#generate').isEnabled(), true);
  const tones = Buffer.alloc(160 * 160 * 3);
  for (let y = 0; y < 160; y++) for (let x = 0; x < 160; x++) {
    const i = (y * 160 + x) * 3;
    tones[i] = Math.floor(x * 1.5);
    tones[i + 1] = Math.floor(y * 1.5);
    tones[i + 2] = (x + y) % 256;
  }
  await upload('Оттенки.jpg', await sharp(tones, { raw: { width: 160, height: 160, channels: 3 } }).jpeg().toBuffer());
  await page.locator('#technique').selectOption('intarsia');
  await page.locator('#width').fill('10');
  await page.locator('#height').fill('100');
  await page.locator('#generate').click();
  await visiblePattern(10, 100);
  const paletteCount = await page.locator('.legend-text strong').count();
  assert.ok(paletteCount > 2 && paletteCount <= 32);
  await assertNoHorizontalOverflow();
  assert.equal(await page.locator('#legend').evaluate((el) => el.scrollHeight <= el.clientHeight), true);
  await screenshot('08-many-colors.png');
  await page.locator('#photo-size').click();
  assert.equal(await page.locator('#width').inputValue(), '160');
  assert.equal(await page.locator('#height').inputValue(), '160');
  await page.locator('.stale-preview').waitFor();
  await page.locator('#generate').click();
  await visiblePattern(160, 160);
  await page.locator('.grid-switch').click();
  assert.equal(await page.locator('.cell-grid').count(), 1);
  await page.locator('.chart-scroll').evaluate((node) => { node.scrollTop = 218; });
  const centerRow = () => page.locator('.chart-scroll').evaluate((node) => {
    const raster = node.querySelector('.chart-raster').getBoundingClientRect();
    return (node.getBoundingClientRect().top + node.clientHeight / 2 - raster.top) / raster.height * 160;
  });
  const beforeZoom = await centerRow();
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  assert.ok(Math.abs(await centerRow() - beforeZoom) < 0.5);
  await page.locator('.fit-button').click();
  await page.locator('#width').fill('800');
  await page.locator('#height').fill('600');
  await page.locator('#generate').click();
  await visiblePattern(800, 600);
  for (const width of [1280, 768, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await page.waitForFunction(() => {
      const scroll = document.querySelector('.chart-scroll');
      return scroll.scrollWidth <= scroll.clientWidth && scroll.scrollHeight <= scroll.clientHeight;
    });
    const toolbarFits = await page.locator('.chart-toolbar').evaluate((el) => el.scrollWidth <= el.clientWidth);
    assert.equal(toolbarFits, true);
    await assertNoHorizontalOverflow();
  }
  await screenshot('09-mobile-overview.png');
  // A downscaled overview samples existing cells without introducing gray.
  await page.setViewportSize({ width: 1440, height: 1000 });
  const size = 1024;
  const checker = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    if ((Math.floor(i / size) + i) % 2) checker.writeUIntBE(0xffffff, i * 3, 3);
  }
  const chess = await sharp(checker, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
  await upload('Шахматы.png', chess);
  await page.locator('#width').fill(String(size));
  await page.locator('#height').fill(String(size));
  await page.locator('#technique').selectOption('filet');
  await page.locator('#generate').click();
  await visiblePattern(size, size);
  await page.locator('.zoom-hint').waitFor();
  const box = await page.locator('#pattern-preview').boundingBox();
  const clip = { x: Math.ceil(box.x) + 24, y: Math.ceil(box.y) + 24, width: 128, height: 128 };
  const rendered = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer();
  const colors = new Set();
  for (let i = 0; i < rendered.length; i += 3) colors.add(rendered.readUIntBE(i, 3));
  assert.deepEqual([...colors].sort((a, b) => a - b), [0, 0xffffff]);
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  assert.equal(await page.locator('#zoom-value').textContent(), '1×');
  assert.equal(await page.locator('.zoom-hint').count(), 0);
  assert.deepEqual(pageErrors, []);
  assert.ok(
    !consoleErrors.some((message) =>
      /Content Security Policy|Refused to apply inline style|Uncaught/.test(message),
    ),
    consoleErrors.join('\n'),
  );
  console.log(
    'Браузерный сценарий пройден: две техники, валидация, неизменность растра, вход и регистрация, отложенная загрузка PNG, закрытая история, повторный вход, разделение аккаунтов и адаптивность.',
  );
} finally {
  await browser.close();
}
