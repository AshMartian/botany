import { chooseStructure } from './helpers/construction';
import { chooseOption } from './helpers/selection';
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
// Seeded UI stress fixture only: this suite measures reachability and presentation,
// not funded progression, worker runtime, rover motion or economy pacing.
test('construction supply and machine orders stay readable and reachable in four viewports', async ({
  page,
}, info) => {
  const evidence = path.resolve(
    process.env.AUTOMATION_UX_EVIDENCE_DIR || 'playtest-results/automation-ux'
  );
  mkdirSync(evidence, { recursive: true });
  const sourcePaths = [
    'src/views/gui/WorldBuild.vue',
    'src/views/gui/WorldStation.vue',
    'src/views/gui/WorldSupply.vue',
    'src/views/gui/MaterialSupplySummary.vue',
    'src/views/gui/WorldFlow.vue',
    'src/models/machines/MaterialAccess.ts',
    'src/stores/materialStore.ts',
  ];
  const hashes = () =>
    Object.fromEntries(
      sourcePaths.map((file) => [
        file,
        createHash('sha256')
          .update(readFileSync(path.join(process.env.AUTOMATION_UX_ROOT || process.cwd(), file)))
          .digest('hex'),
      ])
    );
  const before = hashes(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const ids = await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      ip = '/src/stores/inventoryStore.ts',
      cp = '/src/stores/colonyStore.ts',
      itemp = '/src/models/machines/Production.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      pack = (await import(ip)).useInventoryStore(),
      colony = (await import(cp)).useColonyStore();
    const debug = (window as any).__GAME_DEBUG__;
    const storage = debug.placeBuildingNearPlayer('storage_depot_01', -6, 7),
      processor = debug.placeBuildingNearPlayer('replicator_01', 6, 7),
      rover = debug.placeBuildingNearPlayer('hauler_01', -7, -3);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [storage, processor, rover]);
    await p.load();
    await p.transact(({ production }: any) => {
      production.units[storage] = { stock: { iron: 5, regolith: 2 }, batches: 0, progress: 0 };
      production.units[processor] = {
        stock: {},
        recipeId: 'refine_iron',
        batches: 1,
        progress: 0,
        status: 'Waiting for input',
      };
      return '';
    });
    await pack.addItem(pack.currentPlayerId, (await import(itemp)).productionItem('regolith', 3));
    if (!(await colony.edit((d: any) => {
      d.names[storage] =
        'North Materials Storage with a deliberately long descriptive name for the receiving and construction district';
    }))) throw Error(colony.message);
    b.enterWorldBuild(processor);
    return { storage, processor, rover };
  });
  const ui = page.getByTestId('world-build-view'),
    measurements: any[] = [];
  const action = (name: string) => ui.getByRole('button', { name, exact: true });
  async function measure(label: string) {
    const controls = ui.locator(
      'header button, aside.navigation button, footer button, footer select, footer input:not([type="checkbox"]), footer summary, .flow-toggle, .flow-dock button, .flow-dock select'
    );
    let minHeight = Infinity;
    const checked = [];
    for (const control of await controls.all()) {
      if (!(await control.isVisible())) continue;
      await control.scrollIntoViewIfNeeded();
      const box = await control.boundingBox();
      expect(box, label).toBeTruthy();
      if (!box) throw Error('Missing box');
      minHeight = Math.min(minHeight, box.height);
      expect(box.height, label).toBeGreaterThanOrEqual(43.9);
      const hit = await control.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          h = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return h === el || (!!h && el.contains(h));
      });
      expect(hit, `${label}: ${await control.textContent()}`).toBe(true);
      expect(box.x, label).toBeGreaterThanOrEqual(-1);
      expect(box.x + box.width, label).toBeLessThanOrEqual((page.viewportSize()?.width || 0) + 1);
      checked.push(
        (
          (await control.textContent()) ||
          (await control.getAttribute('aria-label')) ||
          'control'
        ).trim()
      );
    }
    const overflow = await ui.evaluate((el) => ({
      world: el.scrollWidth - el.clientWidth,
      footer:
        (el.querySelector('footer')?.scrollWidth ?? 0) -
        (el.querySelector('footer')?.clientWidth ?? 0),
    }));
    expect(overflow.world).toBeLessThanOrEqual(1);
    expect(overflow.footer).toBeLessThanOrEqual(1);
    measurements.push({ label, controls: checked.length, minHeight, overflow, checked });
  }
  await expect(ui).toBeVisible();
  await page.getByTestId('world-flow').click();
  await expect(page.getByTestId('flow-layer')).toBeVisible();
  await measure('flow-layer');
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-flow.png`) });
  await action('Close flow').click();
  await measure('processor');
  await action('Load 3 Regolith').click();
  await action('Save order').click();
  await expect(ui.getByRole('status').last()).toContainText('Order saved');
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-processor.png`) });
  await page.evaluate(async (id) => {
    const pp = '/src/stores/productionStore.ts';
    await (await import(pp)).useProductionStore().transact(({ production }: any) => {
      production.units[id].stock.regolith = 20;
      return '';
    });
  }, ids.storage);
  await chooseStructure(page, 'replicator_01');
  await expect(ui.getByRole('button', { name: /^(Hide m|M)aterials/ })).toHaveAttribute(
    'aria-expanded',
    'false'
  );
  const groundAccess = await ui.evaluate((el) => {
    const stack = el.querySelector('.world-toolbar')?.getBoundingClientRect();
    const toolbar = stack?.height ? stack : el.querySelector('header')?.getBoundingClientRect();
    const footer = el.querySelector('footer')?.getBoundingClientRect();
    if (!toolbar || !footer) return null;
    const minY = toolbar.bottom + 12,
      maxY = (footer.left > window.innerWidth / 2 ? window.innerHeight : footer.top) - 12,
      w = window.innerWidth;
    for (const x of [w * 0.5, w * 0.4, w * 0.6])
      for (const y of [(minY + maxY) / 2, minY, maxY]) {
        const hit = document.elementFromPoint(x, y);
        if (hit?.closest('[data-testid="world-ground"]'))
          return { x, y, space: maxY - minY, footerTop: footer.top };
      }
    return null;
  });
  expect(groundAccess).toBeTruthy();
  if (!groundAccess) throw Error('No usable ground between toolbar and footer');
  expect(groundAccess.space).toBeGreaterThan(44);
  await page.mouse.click(groundAccess.x, groundAccess.y);
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const bp = '/src/stores/buildingStore.ts';
        return !!(await import(bp)).useBuildingStore().worldAim;
      })
    )
    .toBe(true);
  measurements.push({ label: 'compact-supply-ground-access', ...groundAccess });
  await page.screenshot({
    path: path.join(evidence, `${info.project.name}-closed-supply-ground.png`),
  });
  await chooseStructure(page, 'industrial_factory_01');
  await expect(page.getByTestId('material-supply-summary')).toContainText('300 m');
  await ui.getByRole('button', { name: /^(Hide m|M)aterials/ }).click();
  await ui.getByText(/Eligible Storage Zones/).click();
  await expect(page.getByTestId('material-supply-summary')).toContainText(
    'North Materials Storage'
  );
  await action('How to supply').click();
  await expect(ui.getByLabel('Supply steps')).toContainText('power Terr-C');
  await measure('factory-supply');
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-supply.png`) });
  const supply = page.getByTestId('material-supply-summary');
  await supply.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-source-split.png`) });
  await expect(ui.getByRole('checkbox', { name: /Nearby storage/ })).toHaveCount(0);
  await expect(supply).toContainText('North Materials Storage');
  await action('Done').click();
  await page.evaluate(async (id) => {
    const p = '/src/stores/buildingStore.ts';
    (await import(p)).useBuildingStore().enterWorldBuild(id);
  }, ids.storage);
  await action('Move items').click();
  await measure('storage-transfer');
  await chooseOption(ui.getByLabel('Transfer item'), 'iron');
  await ui.getByRole('spinbutton', {name:'Quantity',exact:true}).fill('1');
  await action('Take to pack').click();
  await expect(ui.getByRole('status').last()).toContainText('Items collected');
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-storage.png`) });
  await action('Done').click();
  await page.evaluate(async (id) => {
    const p = '/src/stores/buildingStore.ts';
    (await import(p)).useBuildingStore().enterWorldBuild(id);
  }, ids.rover);
  await action('Set route').click();
  await chooseOption(ui.getByLabel('Pickup', { exact: true }), ids.storage);
  await chooseOption(ui.getByLabel('Delivery', { exact: true }), ids.processor);
  await chooseOption(ui.getByLabel('Rover cargo'), 'iron');
  await expect(action('Save route')).toBeEnabled();
  await measure('rover-route');
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-route.png`) });
  await action('Save route').click();
  await expect(ui).toContainText('Route saved');
  await action('Done').click();
  expect(errors).toEqual([]);
  expect(hashes()).toEqual(before);
  writeFileSync(
    path.join(evidence, `${info.project.name}-measurements.json`),
    JSON.stringify(
      {
        scope: 'Seeded UI fixture; no funded progression or motion certification',
        viewport: page.viewportSize(),
        measurements,
        errors,
        sourceSha256: before,
      },
      null,
      2
    ) + '\n'
  );
});
