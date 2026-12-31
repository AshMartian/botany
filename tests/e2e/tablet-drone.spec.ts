import { test, expect } from '@playwright/test';

test.use({
  hasTouch: true,
  isMobile: true,
  viewport: { width: 906, height: 568 },
  reducedMotion: 'reduce',
});
test('tablet drone keeps the building, station labels, flow and placement actions accessible', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/mars/patch_29_29.raw', (route) =>
    route.fulfill({
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
      body: Buffer.alloc(128 * 128 * 2, 136),
    })
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const id = await page.evaluate(async () => {
    const debug = (window as any).__GAME_DEBUG__;
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts';
    const buildings = (await import(bp)).useBuildingStore(),
      store = (await import(pp)).useProductionStore();
    const id = debug.placeBuildingNearPlayer('replicator_01', 1, 6);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(buildings, [id]);
    await store.load();
    await store.transact(({ production }: any) => {
      production.units[id] = { stock: {}, recipeId: 'refine_iron_ore', batches: 1, progress: 0 };
      return '';
    });
    debug.openMachineMenu(id, 'replicator_01');
    return id;
  });
  await page.getByTestId('machine-building-inspector').getByRole('button', {name:'Configure in 3D',exact:true}).tap();
  const world = page.getByTestId('world-build-view');
  const button = (name: string) => world.getByRole('button', { name, exact: true });
  const shot = async (name: string) => page.screenshot({ path: info.outputPath(name + '.png') });
  const check = async (selector: string) => {
    expect(
      await world.locator(selector).evaluateAll((els) =>
        els
          .filter((el) => {
            const box = el.getBoundingClientRect(),
              target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return !target || !el.contains(target) || box.height < 43.9 || box.width < 43.9;
          })
          .map((el) => el.outerHTML.slice(0, 130))
      )
    ).toEqual([]);
  };
  const side = async (selector='.command-panel') => {
    const panel = world.locator(selector);
    await expect(panel).toBeVisible();
    await expect.poll(()=>panel.evaluate((el)=>{
      const r=el.getBoundingClientRect();
      const toolbar=document.querySelector('.world-toolbar header')!.getBoundingClientRect();
      return r.left >= innerWidth*.48 && innerWidth-r.right <=20 && r.top >= toolbar.bottom && r.height>=innerHeight*.60 && el.scrollWidth<=el.clientWidth+1;
    })).toBe(true);
    await expect(button('Expand command dock')).toBeHidden();
  };
  await side();
  await shot('inspector');
  await page.getByTestId('world-flow').tap();
  const card = world.locator('[data-flow="' + id + '"]');
  await card.tap();
  await expect(card).toContainText('Need 2 Iron Ore');
  await shot('flow');
  await expect(world.locator('.surface > .leaders')).toHaveCount(0);
  await check('.navigation button,.flow-dock button,.flow-card');
  await button('Manage station').tap();
  await world.getByRole('button', {name:'Configure in 3D',exact:true}).tap();
  const markers = world.locator('[data-spatial-point]');
  await expect(markers).toHaveCount(6);
  await shot('station');
  await check('[data-spatial-point],.navigation button,.editor .bar button,[data-spatial-row]');
  const bounds = await markers.evaluateAll((nodes) =>
    nodes.map((n) => n.getBoundingClientRect().toJSON())
  );
  const center = await world.locator('[data-spatial-hit="recipe"]').evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  for (const r of bounds) {
    expect(
      r.left > center.x + 42 ||
        r.right < center.x - 42 ||
        r.bottom < center.y - 42 ||
        r.top > center.y + 42
    ).toBeTruthy();
  }
  await world.locator('[data-spatial-point="cargo"]').tap();
  await expect(world.getByTestId('structure-plan')).toHaveAttribute('data-feature', 'cargo');
  await button('Terrain').tap();
  await expect(world.getByTestId('world-plan')).toBeVisible();
  await page.touchscreen.tap(114, 377);
  await expect(world.getByTestId('world-footprint')).toBeVisible();
  await expect(world.getByTestId('world-plan')).toBeEnabled();
  await expect(world.getByTestId('world-place')).toBeDisabled();
  await side();
  await shot('terrain');
  await check('[data-testid="world-plan"],[data-testid="world-place"],.navigation button');
  await expect(button('Polygon')).toBeInViewport({ ratio: 1 });
  await button('Polygon').tap();
  await expect(world.getByText(/0 \/ .* corners/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button('Expand command dock')).toBeVisible();
  await button('Expand command dock').tap();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(button('Expand command dock')).toBeHidden();
  await check('.navigation button');
  await expect(button('Terrain')).toBeVisible();
  for (const [width,height] of [[1024,768],[906,568],[844,390],[568,320]]) {
    await page.setViewportSize({width,height});
    for (const tool of ['Wire','Pipe','Conveyor','Roads','Manage','Structures']) {
      await button(tool).tap();
      await side(tool==='Structures'?'.market-frame':'.command-panel');
      if(tool==='Wire'||(width===906 && tool==='Structures')) await shot(tool+'-'+width);
      if(tool!=='Structures'){
        const ground=parseFloat(await world.getAttribute('data-ground-width')||'0');
        const panel=await world.locator('.command-panel').boundingBox();
        expect(ground).toBeLessThanOrEqual(panel?.x ?? 0);
        expect(ground).toBeGreaterThan(width*.43);
      }
    }
  }
  expect(errors).toEqual([]);
});
