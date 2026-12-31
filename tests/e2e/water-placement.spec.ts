import { test, expect } from '@playwright/test';
import { chooseStructure, fundDesign } from './helpers/construction';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 906, height: 568 },
  reducedMotion: 'reduce',
});

test('ice overlay tracks live stock and a funded tank explains its blocked footprint after scrolling', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (line) => {
    if (line.type() === 'error' && /shader|GL_INVALID|WebGL|ice-map/i.test(line.text()))
      errors.push(line.text());
  });
  await page.route('**/mars/patch_*.raw', (r) =>
    r.fulfill({
      body: Buffer.alloc(128 * 128 * 2, 136),
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await fundDesign(page, 'water_extractor_01');
  await fundDesign(page, 'water_tank_01');
  await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
  const world = page.getByTestId('world-build-view');
  await chooseStructure(page, 'water_extractor_01');
  const map = world.getByTestId('ice-map'),
    build = world.getByTestId('world-place');
  const reason = world.getByTestId('placement-reason'),
    ring = world.getByTestId('world-footprint');
  const count = () =>
    page.evaluate(
      () =>
        (window as any).scene.meshes.filter(
          (m: any) => m.name === 'construction-ice' && !m.isPickable && m.getTotalIndices() > 0
        ).length
    );
  await expect(map).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(count).toBe(1);
  await page.touchscreen.tap(143, 248);
  await expect(build).toBeEnabled();
  await expect(ring).toContainText('Ready');
  await expect(world.getByTestId('placement-survey')).toContainText('Scan nearby ground for water.');
  await expect(map).toContainText('Buried ice');
  await expect(world.locator('.ice-reading').first()).toBeVisible();
  await page.screenshot({ path: info.outputPath('ice-map.png') });
  await map.tap();
  await expect.poll(count).toBe(0);
  await expect(world.locator('.ice-reading')).toHaveCount(0);
  await map.tap();
  await expect.poll(count).toBe(1);
  await page.evaluate(() => {
    const c = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('colony');
    const ice = c.surveyWater(c.aim);
    c.data.spent[ice.key] = ice.capacity;
  });
  await expect(ring).toContainText('Dry');
  await expect(reason).toContainText('No water');
  await page.screenshot({ path: info.outputPath('ice-dry.png') });
  await page.touchscreen.tap(392, 251);
  await expect(ring).toContainText('Ready');
  await build.tap();
  await expect.poll(count).toBe(0);
  await chooseStructure(page, 'water_tank_01');
  await page.touchscreen.tap(392, 251);
  await expect(reason).toContainText('Water Extractor');
  await expect(reason).toContainText('m away');
  await expect(world.getByTestId('world-plan')).toBeDisabled();
  await expect(build).toBeDisabled();
  await page.screenshot({ path: info.outputPath('tank-clearance.png') });
  await page.touchscreen.tap(35, 135);
  await expect(reason).toContainText('Outside reach');
  await expect(build).toBeDisabled();
  await world.getByTestId('command-panel').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(reason).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('tank-blocked.png') });
  // Terr-A now clears the occupied preview before construction is enabled.
  await page.touchscreen.tap(270, 284);
  await expect(reason).toContainText('moving clear');
  await expect(build).toBeDisabled();
  await expect(build).toBeEnabled();
  await page.touchscreen.tap(150, 277);
  await expect(build).toBeEnabled();
  await expect(reason).toHaveCount(0);
  await build.tap();
  await expect(build).toBeHidden();
  expect(errors).toEqual([]);
});

test('a tap through an ice reading selects that lens without spending an unfunded blueprint', async ({
  page,
}, info) => {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.getByRole('button', { name: 'Open construction', exact: true }).tap();
  const world = page.getByTestId('world-build-view');
  await chooseStructure(page, 'water_extractor_01');
  const readings = world.locator('.ice-reading').filter({ hasText: /\d+ L/ });
  const target = readings.first();
  await expect(target).toBeVisible();
  const litres = parseFloat(await target.innerText());
  const box = await target.boundingBox();
  if (!box) throw Error('Expected an ice label in the viewport');
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(world.getByTestId('world-footprint')).toContainText(
    'Plan only · ' + litres.toFixed(1) + ' L'
  );
  await expect(world.getByTestId('placement-reason')).toContainText('3 Iron');
  await expect(world.getByTestId('world-place')).toBeDisabled();
  await expect(world.getByTestId('world-plan')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('ice-plan.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(world.getByTestId('ice-map')).toBeInViewport({ ratio: 1 });
  await expect(world.getByTestId('placement-reason')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('ice-portrait.png') });
  await world.getByTestId('ice-map').tap({ timeout: 3000 });
  await expect(readings).toHaveCount(0);
});
