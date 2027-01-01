import { expect, type Page } from '@playwright/test';

/** Prepared surface fixtures start after landing. Preserve a saved location on reload. */
export async function startAtConstructionSite(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({ position: { x: 3744 / 18432, z: 3744 / 9216 }, timestamp: Date.now() })
      );
  });
}

/** A flat raster still has procedural surface detail. Start near its stationary
 * point, well away from patch edges, for a repeatable zero-fill history trial. */
export async function startOnLevelPlot(page: Page) {
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 ** 2; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem('playerGlobalPosition', JSON.stringify({
        position: { x: 3613 / 18432, z: 3770 / 9216 }, timestamp: Date.now(),
      }));
  });
}

/** Reveal an occasional command without changing the active tool until chosen. */
export async function chooseWorldTool(page: Page, name: string, touch = false) {
  const world = page.getByTestId('world-build-view');
  const menu = world.getByRole('menu', { name: 'Site tools', exact: true });
  if (!(await menu.isVisible())) {
    const trigger = world.getByRole('button', { name: /^Site tools/ });
    if (touch) await trigger.tap();
    else await trigger.click();
  }
  const item = menu.getByRole('menuitem', { name, exact: true });
  if (touch) await item.tap();
  else await item.click();
  await expect(menu).toBeHidden();
}

/** Choose a design through the live marketplace, including cards below the fold. */
export async function chooseStructure(page: Page, id: string) {
  const ui = page.getByTestId('world-build-view');
  await expect(ui).toHaveAttribute('data-camera', 'drone');
  const market = ui.getByTestId('structure-market');
  if (!(await market.isVisible())) {
    const back = ui.getByTestId('back-to-market');
    if (await back.isVisible()) await back.click();
    else await ui.getByRole('button', { name: 'Structures', exact: true }).click();
  }
  const tile = market.getByTestId(`blueprint-${id}`);
  const touch = await page.evaluate(() => matchMedia('(hover: none)').matches);
  if (touch) await tile.tap();
  else await tile.hover();
  await market.getByTestId(`build-blueprint-${id}`)[touch ? 'tap' : 'click']();
  await expect(market).toBeHidden();
  await expect(ui.getByTestId('selected-structure')).toHaveAttribute('data-blueprint-id', id);
}

// Preserve the original world-space test plots when the inspector reserves a viewport strip.
export async function constructionPoint(page: Page, x: number, y: number) {
  // The layout changes throughout takeoff. Measure the final viewport before picking.
  await page.locator('[data-testid="world-build-view"][data-camera="drone"]').waitFor();
  const offset = await page
    .getByTestId('world-build-view')
    .evaluate(
      (root) => (innerWidth - parseFloat(root.getAttribute('data-ground-width') || '')) / 2
    );
  return { x: x - offset, y };
}
export async function surfaceClick(page: Page, x: number, y: number) {
  const point = await constructionPoint(page, x, y);
  await page.mouse.click(point.x, point.y);
}
export async function surfaceMove(page: Page, x: number, y: number, options?: { steps: number }) {
  const point = await constructionPoint(page, x, y);
  await page.mouse.move(point.x, point.y, options);
}

// Explicitly fund only the requested catalog card, without placing it.
export async function fundDesign(page: Page, id: string) {
  await page.evaluate(async (id) => {
    const bp = '/src/stores/buildingStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      mp = '/src/models/machines/Production.ts',
      ap = '/src/models/machines/MaterialAccess.ts';
    const b = (await import(bp)).useBuildingStore(),
      inventory = (await import(ip)).useInventoryStore();
    const { materialId } = await import(ap),
      { productionItem } = await import(mp);
    const cost = b.configuredBlueprint(
      b.availableBlueprints.find((d: { id: string }) => d.id === id)
    ).resourceCost;
    for (const [name, q] of Object.entries(cost)) {
      if (
        (await inventory.addItem(
          inventory.currentPlayerId,
          productionItem(materialId(name), q)
        )) !== q
      )
        throw Error('Missing materials for ' + id);
    }
  }, id);
}
