import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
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

  await page.goto(url, { waitUntil: 'networkidle' });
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
  const downloadEvent = page.waitForEvent('download');
  await modal.locator('#register-button').click();
  const download = await downloadEvent;
  assert.equal(download.suggestedFilename(), 'Тюльпан_схема.png');
  const downloaded = await readFile(await download.path());
  const metadata = await sharp(downloaded).metadata();
  assert.equal(metadata.width, 36);
  assert.ok(metadata.height > 40);
  assert.equal(metadata.format, 'png');
  await waitText('Файл передан браузеру для сохранения. Схема доступна в истории.');
  assert.equal(await page.locator('#account-status').textContent(), login);
  await visiblePattern(36, 40);

  // History is loaded only after login; details and repeat downloads work.
  await historyNav.click();
  await historyPanel.locator('.history-item').first().waitFor();
  assert.equal(await historyPanel.locator('.history-item').count(), 1);
  const historyBody = await (await context.request.get(url + '/api/history')).json();
  const firstId = historyBody.items[0].id;
  assert.equal(metadata.height, 40 + historyBody.items[0].legend_height);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.history-thumbnail img')].every(
      (image) => image.complete && image.naturalWidth > 0,
    ),
  );
  await screenshot('05-history.png');
  await historyPanel.getByRole('button', { name: 'Просмотреть' }).click();
  await page.locator('#history-detail').waitFor();
  await page.waitForFunction(
    () =>
      document.querySelector('#history-original')?.naturalWidth === 360 &&
      document.querySelector('#history-preview')?.naturalWidth === 36,
  );
  await screenshot('06-history-detail.png');
  const repeatEvent = page.waitForEvent('download');
  await page.locator('#history-download').click();
  const again = await repeatEvent;
  assert.deepEqual(await readFile(await again.path()), downloaded);
  await page.getByRole('button', { name: 'К истории' }).click();
  assert.equal(await historyPanel.locator('.history-item').count(), 1);
  await constructorNav.click();
  await visiblePattern(36, 40);

  // The selected image, parameters and preview survive switching SPA pages.
  for (const viewportWidth of [320, 768, 1280]) {
    await page.setViewportSize({ width: viewportWidth, height: 800 });
    await assertNoHorizontalOverflow();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot('07-mobile.png');
  await upload('Черно-белый.jpg', await sharp(contrasting).jpeg({ quality: 95 }).toBuffer());
  await page.locator('#pattern-preview').waitFor({ state: 'hidden' });
  await page.locator('#width').fill('10');
  await page.locator('#height').fill('10');
  await page.locator('#technique').selectOption('filet');
  await page.locator('#generate').click();
  await visiblePattern(10, 10);
  await waitText('Схема сформирована и сохранена в истории.');
  assert.deepEqual((await page.locator('.legend-text strong').allTextContents()).sort(), [
    '#000000',
    '#FFFFFF',
  ]);
  await assertNoHorizontalOverflow();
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
  await page.locator('#logout').click();
  await waitText('Вы вышли из учётной записи.');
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
  await page.waitForFunction(
    () => document.querySelectorAll('#history-panel .history-item').length === 2,
  );
  // Session invalidation is rechecked by the server on protected actions.
  await context.clearCookies();
  await historyPanel.getByRole('button', { name: 'Просмотреть' }).first().click();
  await modal.getByRole('heading', { name: 'Вход в аккаунт' }).waitFor();
  assert.equal(await historyPanel.count(), 0);
  await modal.getByRole('button', { name: 'Закрыть' }).click();

  await page.goto(url + '/#history', { waitUntil: 'networkidle' });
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
