import { chromium, devices } from 'playwright';
import { strict as assert } from 'node:assert';

const base = process.argv[2];
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ ...devices['iPad Pro 11 landscape'] });
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('response', (res) => {
    if (res.url().startsWith(base) && res.status() >= 400) errors.push(res.url());
  });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  const play = page.getByRole('button', { name: /^play\s*↗$/i });
  await play.waitFor({ timeout: 20000 });
  const manifestUrl = await page.locator('link[rel=manifest]').evaluate((el) => el.href);
  const manifest = await (await page.request.get(manifestUrl)).json();
  assert.equal(manifest.display, 'standalone');
  assert.equal(new URL(manifest.start_url, manifestUrl).href, base);
  assert.equal(new URL(manifest.scope, manifestUrl).href, base);
  const icon = await page.locator('link[rel=apple-touch-icon]').evaluate((el) => el.href);
  for (const url of [icon, ...manifest.icons.map((i) => new URL(i.src, manifestUrl).href)]) {
    assert.equal(new URL(url).origin, new URL(base).origin);
    assert.ok((await page.request.get(url)).ok(), url);
  }
  await page.reload();
  await play.waitFor();
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 10000 });
  await play.tap();
  // A new mission opens with the skippable Pioneer launch. Exercise its touch escape
  // before checking the ordinary HUD; older builds can enter the HUD directly.
  const skip = page.getByRole('button', { name: /Choose landing site|Skip to landing/i });
  const hud = page.getByTestId('field-survey');
  await Promise.race([skip.waitFor({ timeout: 60000 }), hud.waitFor({ timeout: 60000 })]);
  if (await skip.isVisible()) await skip.tap();
  const landing = page.locator('.orbital-map[data-arrival="true"]');
  await Promise.race([landing.waitFor({ timeout: 60000 }), hud.waitFor({ timeout: 60000 })]);
  if (await landing.isVisible()) {
    const land = landing.getByRole('button', { name: 'Land here', exact: true });
    const risk = landing.locator('.arrival-commit').getByRole('checkbox');
    // The elevation can arrive while consent is being selected. Its risk
    // classification may replace the checkbox and deliberately clear consent.
    // Retry only while landing is disabled; never bypass the confirmation.
    const deadline = Date.now() + 30000;
    while (!(await land.isEnabled()) && Date.now() < deadline) {
      if (await risk.isVisible()) {
        try {
          await risk.check({ timeout: 1500 });
        } catch {
          // Re-evaluate after a risk change or a temporarily replaced control.
        }
      }
      if (!(await land.isEnabled())) await page.waitForTimeout(100);
    }
    assert.ok(await land.isEnabled(), 'Landing must become available after risk confirmation');
    await land.tap();
  }
  await hud.waitFor({ timeout: 60000 });
  const navigation = page.getByRole('button', { name: 'Open navigation', exact: true });
  if (await navigation.isVisible()) await navigation.tap();
  await page.getByRole('button', { name: 'Open performance panel' }).tap();
  await page.getByRole('button', { name: 'Start capture' }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'iPad emulation passed on Chromium. Home screen assets, worker, reload, touch Play, HUD and Perf.'
  );
} finally {
  await browser.close();
}
