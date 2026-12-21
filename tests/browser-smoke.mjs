import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const base = process.env.BROWSER_TEST_URL;
if (!base) throw new Error('Укажите BROWSER_TEST_URL отдельного запущенного тестового сервиса.');
const login = `BrowserUser${randomUUID().replaceAll('-', '').slice(0, 12)}@`;
const source = await sharp({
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
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  // The local test service uses its own self-signed HTTPS certificate.
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    acceptDownloads: true,
    viewport: { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.getByText('Выберите исходное изображение.', { exact: true }).waitFor();
  await page
    .locator('#file')
    .setInputFiles({ name: 'Тест-изображение.png', mimeType: 'image/png', buffer: source });
  await page.locator('#upload-button').click();
  await page.getByText('Изображение загружено и прошло проверку.', { exact: true }).waitFor();
  await page.locator('#width').fill('9');
  await page.locator('#height').fill('10');
  await page.locator('#generate').click();
  await page.locator('#error').waitFor({ state: 'visible' });
  assert.match(await page.locator('#error').textContent(), /от 10 до 2500 клеток/);
  await page.locator('#width').fill('10');
  await page.locator('#technique').selectOption('filet');
  await page.locator('#generate').click();
  await page.locator('#pattern-preview').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('#pattern-preview').naturalWidth === 10);
  assert.equal(await page.locator('#pattern-preview').evaluate((image) => image.naturalHeight), 10);
  await page.locator('#zoom').fill('8');
  assert.equal(
    await page.locator('#pattern-preview').evaluate((image) => image.style.width),
    '80px',
  );
  const swatch = page.locator('.swatch').first();
  assert.ok(await swatch.count());
  assert.notEqual(
    await swatch.evaluate((node) => getComputedStyle(node).backgroundColor),
    'rgba(0, 0, 0, 0)',
  );
  await page.locator('#download').click();
  await page.locator('#error').waitFor({ state: 'visible' });
  assert.match(await page.locator('#error').textContent(), /войдите/i);
  await page.locator('#login').fill(login);
  await page.locator('#password').fill('BrowserPass123@');
  const downloading = page.waitForEvent('download');
  await page.locator('#register-button').click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), 'Тест-изображение_схема.png');
  const metadata = await sharp(await readFile(await download.path())).metadata();
  assert.equal(metadata.width, 10);
  assert.equal(metadata.height, 50);
  assert.equal(metadata.format, 'png');
  await page.locator('#history-list .history-item').first().waitFor();
  assert.equal(await page.locator('#history-list .history-item').count(), 1);
  await page.locator('#history-list button').first().click();
  await page.locator('#history-detail').waitFor({ state: 'visible' });
  await page.waitForFunction(
    () =>
      document.querySelector('#history-original').naturalWidth > 0 &&
      document.querySelector('#history-preview').naturalWidth > 0,
  );
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('#history-list .history-item').first().waitFor();
  await page.locator('#pattern-preview').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#account-status').textContent(), login);
  await page.locator('#logout').click();
  await page.getByText('Вы вышли из учётной записи.', { exact: true }).waitFor();
  assert.equal(await page.locator('#account-status').textContent(), 'Гость');
  assert.equal(await page.locator('#history-panel').isVisible(), false);
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
  }
  assert.deepEqual(pageErrors, []);
  assert.ok(
    !consoleErrors.some((message) =>
      /Content Security Policy|Refused to apply inline style|Uncaught/.test(message),
    ),
    consoleErrors.join('\n'),
  );
  console.log(
    'Браузерный сценарий пройден: загрузка, валидация, предпросмотр, масштаб, авторизация, PNG, история, перезагрузка и выход.',
  );
} finally {
  await browser.close();
}
