import { aimFieldKit } from './helpers/placementAim';
import { captureUi } from './helpers/uiAudit';
import { expect, test, type Page } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { ready } from './helpers/excavatorReview';

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const buildings = s.get('building');
    const site = buildings.placedBuildings.find((b: any) => b.blueprintId === 'replicator_01');
    const q = site?.rotation;
    return {
      target: buildings.worldAim,
      count: buildings.placedBuildings.length,
      kits: s.get('inventory').getItemById('replicator_kit')?.quantity ?? 0,
      angle: q && (Math.round((360 * Math.atan2(q.y, q.w)) / Math.PI) + 360) % 360,
    };
  });
}

test('turn one kit in both cameras, drag the heading and build once at the selected angle', async ({
  page,
  context,
  baseURL,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (!baseURL) throw Error('The game URL is required');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 ** 2; i++) raw.writeUInt16LE(32768, 2 * i);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=balanced');
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  await page.evaluate(async () => {
    const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const inv = s.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemClassFromId('replicator_kit'));
    if (
      !s
        .get('building')
        .startPlacementFromInventory(inv.getItemById('replicator_kit').stackId, 'replicator_01')
    )
      throw Error('Missing kit');
  });
  await aimFieldKit(page);
  const field = page.getByRole('status', { name: 'Placement controls' });
  const angle = page.getByRole('spinbutton', { name: 'Building angle in degrees' });
  const left = page.getByRole('button', { name: 'Rotate left', exact: true });
  const right = page.getByRole('button', { name: 'Rotate right', exact: true });
  const touch = !!info.project.use.hasTouch;
  const shot = (name: string) => captureUi(page, info, name + '.jpg', 94);
  await expect(field.getByRole('button', { name: /^Build Replicator/ })).toBeEnabled();
  await shot('field');
  await angle.fill('17');
  await angle.press('Enter');
  await expect(angle).toHaveValue('17');
  await angle.fill('0');
  await angle.press('Enter');
  if (touch) await left.tap();
  else await page.keyboard.press('z');
  await expect(angle).toHaveValue('345');
  if (touch) await right.tap();
  else await page.keyboard.press('r');
  await expect(angle).toHaveValue('0');
  await page.keyboard.press('Shift+z');
  await expect(angle).toHaveValue('359');
  if (touch) await page.getByRole('button', { name: 'Switch to drone view' }).tap();
  else await page.keyboard.press('b');
  const drone = page.getByTestId('world-build-view');
  const grip = page.getByTestId('rotation-handle');
  await expect(drone).toHaveAttribute('data-camera', 'drone');
  await expect(grip).toBeVisible();
  await expect(angle).toHaveValue('359');
  await expect(drone.getByRole('checkbox', { name: /storage/i })).toHaveCount(0);
  await expect(drone.getByTestId('material-supply-summary')).toHaveCount(0);
  await shot('drone');
  await right.click();
  await expect(angle).toHaveValue('14');
  await left.click();
  await expect(angle).toHaveValue('359');
  await angle.fill('0');
  await angle.press('Enter');
  await expect(grip).toHaveAttribute('data-angle', '0');
  const before = await snapshot(page);
  const box = await grip.boundingBox();
  if (!box) throw Error('No grip');
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  const cdp = await context.newCDPSession(page);
  const dragTouch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id: 5 }],
    });
  if (touch) {
    await dragTouch('touchStart', x + 7, y);
    await dragTouch('touchMove', x + 44, y + 42);
    await expect(angle).not.toHaveValue('0');
    await dragTouch('touchCancel');
    await expect(angle).toHaveValue('0');
    await expect(grip.locator('..')).not.toHaveClass(/turning/);
    expect(await snapshot(page)).toEqual(before);
    await dragTouch('touchStart', x, y);
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
  }
  await expect(grip.locator('..')).toHaveClass(/turning/);
  if (touch) await dragTouch('touchMove', x + 51, y + 33);
  else await page.mouse.move(x + 51, y + 33, { steps: 6 });
  await expect(angle).not.toHaveValue('0');
  await shot('turn');
  if (touch) await dragTouch('touchEnd');
  else await page.mouse.up();
  await expect(grip.locator('..')).not.toHaveClass(/turning/);
  const degrees = Number(await angle.inputValue());
  expect(degrees % 15).not.toBe(0);
  expect(await snapshot(page)).toEqual(before);
  await angle.fill('37');
  await angle.press('Enter');
  await expect(grip).toHaveAttribute('data-angle', '37');
  await page.keyboard.press('Shift+r');
  await expect(angle).toHaveValue('38');
  await page.keyboard.press('z');
  await expect(angle).toHaveValue('23');
  await page.keyboard.press('r');
  await expect(angle).toHaveValue('38');
  await shot('ready');
  await page.getByTestId('place-on-foot').click();
  await expect(field).toBeVisible();
  await expect(angle).toHaveValue('38');
  await expect(field.getByRole('button', { name: /^Build/ })).toBeEnabled();
  await page.keyboard.press('b');
  await expect(drone).toHaveAttribute('data-camera', 'drone');
  await expect(grip).toHaveAttribute('data-angle', '38');
  await page.getByTestId('world-place').click();
  await expect
    .poll(() => snapshot(page))
    .toMatchObject({ kits: 0, count: before.count + 1, angle: 38 });
  await page.reload();
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  await expect
    .poll(() => snapshot(page))
    .toMatchObject({ kits: 0, count: before.count + 1, angle: 38 });
  expect(errors).toEqual([]);
});
