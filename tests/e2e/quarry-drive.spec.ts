import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { ready } from './helpers/excavatorReview';
import { captureUi } from './helpers/uiAudit';

test('drives down real CSG approach, parks under cover without moving home and cuts outward beyond the opening', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.addInitScript(() =>
    localStorage.setItem(
      'playerGlobalPosition',
      JSON.stringify({ position: { x: 3744 / 18432, z: 3744 / 9216 }, timestamp: Date.now() })
    )
  );
  await page.goto(
    '/?quality=' +
      (info.project.name === 'high-desktop'
        ? 'high'
        : info.project.name === 'balanced-desktop'
          ? 'balanced'
          : 'low')
  );
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const fixture = await page.evaluate(async () => {
    const mod = async (p: string) => import('/src/' + p + '.ts');
    const buildings = (await mod('stores/buildingStore')).useBuildingStore();
    const production = (await mod('stores/productionStore')).useProductionStore();
    const machines = (await mod('stores/machineStore')).useMachineStore();
    const { worldPosition } = await mod('models/machines/Spatial');
    const { registerPoint } = await mod('models/terrain/GeologyRegistration');
    const { excavationSitePoint } = await mod('services/ExcavationRoots');
    const origin = (await mod('models/terrain/WorldManager')).default.getGlobalPlayerPosition();
    const debug = (window as any).__GAME_DEBUG__;
    debug.placeBuildingNearPlayer('wind_turbine_01', -14, -6);
    debug.placeBuildingNearPlayer('wind_turbine_01', 14, -6);
    const id = debug.placeBuildingNearPlayer('excavator_01', 0, 4);
    const site = buildings.placedBuildings.find((s: any) => s.id === id);
    for (const s of buildings.placedBuildings) {
      s.globalPosition = worldPosition(s, origin);
      s.anchorVersion = 2;
    }
    const seedModule = '/scripts/qa/seed-sites.ts';
    const { seedSites } = await import(seedModule);
    await seedSites(buildings, buildings.placedBuildings.map((s: any) => s.id));
    const base = excavationSitePoint(site),
      y = base.y;
    const plan = {
      version: 1,
      id: 'preworked-ramp',
      frame: 'raster',
      registration: registerPoint('preworked-ramp', base, 'raster', y),
      base: { ...base },
      surfaceY: y,
      yaw: 0,
      stageDepth: 6,
      opening: [
        { x: base.x - 8, z: base.z + 3 },
        { x: base.x + 8, z: base.z + 3 },
        { x: base.x + 8, z: base.z + 35 },
        { x: base.x - 8, z: base.z + 35 },
      ],
    };
    if (!(await production.configureQuarry(id, plan))) throw Error(production.message);
    if (!(await machines.toggleMachineEnabled(id))) throw Error('Machine toggle failed');
    const service = (await mod('services/ExcavationService')).excavationService(window.scene);
    // Labeled engineering setup: preworked graded CSG columns, no inventory rewards.
    const prepared = JSON.parse(JSON.stringify(production.data));
    for (let z = 4.5; z <= 39; z += 1.5)
      for (const x of [-3, -1.5, 0, 1.5, 3]) {
        const floor = y - (z - 3.3) * 0.3,
          top = z <= 33 ? y + 0.65 : y - 1.25;
        const center = { x: base.x + x, y: (floor + top) / 2, z: base.z + z };
        const axis = { x: 0, y: (top - floor) / 2, z: 0 };
        const column = { quarryColumn: true as const, floorSlope: { x: 0, z: -0.3 } };
        const cutId = 'fixture:' + x + ':' + z;
        await service.prepareCut(prepared, center, 1.2, cutId, { manual: false, axis, column });
        const cut = service.cut(
          prepared,
          { x: base.x + x, y: (floor + top) / 2, z: base.z + z },
          1.2,
          false,
          'fixture:' + x + ':' + z,
          { x: 0, y: (top - floor) / 2, z: 0 },
          false,
          false,
          { quarryColumn: true, floorSlope: { x: 0, z: -0.3 } }
        );
        prepared.excavation = cut.state;
        prepared.ore = cut.ore;
      }
    await production.transact(({ production: state }: any) => {
      state.excavation = prepared.excavation;
      state.ore = prepared.ore;
      state.units[id].stock = {};
      state.units[id].progress = 0;
      return 'Engineering ramp prepared';
    });
    if (!(await machines.toggleMachineEnabled(id))) throw Error('Machine toggle failed');
    debug.openMachineMenu(id, 'excavator_01');
    return { id, base, plan, removed: production.data.excavation.removedVolume };
  });
  await ready(page);
  await expect(page.getByTestId('drive-terr-c')).toBeEnabled();
  await page.getByTestId('drive-terr-c').click();
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  await expect(page.getByTestId('excavator-cab')).toBeVisible();
  const read = () =>
    page.evaluate((id) => {
      const root = window.scene.getTransformNodeByName('placed_' + id + '_root')!;
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const site = stores.get('building').placedBuildings.find((s: any) => s.id === id);
      const state = stores.get('production').data;
      return {
        root: { x: root.position.x, y: root.position.y, z: root.position.z },
        site: JSON.parse(JSON.stringify(site)),
        unit: JSON.parse(JSON.stringify(state.units[id])),
        removed: state.excavation.removedVolume,
        camera: { name: window.scene.activeCamera!.name, y: window.scene.activeCamera!.position.y },
        spent: { ...state.groundSpent },
        worker: structuredClone(window.scene.metadata.excavationWorker),
      };
    }, fixture.id);
  const start = await read();
  await page.keyboard.down('w');
  try {
    await expect
      .poll(async () => (await read()).root.z, { timeout: 35000, intervals: [75] })
      .toBeGreaterThan(start.root.z + 35.5);
  } finally {
    await page.keyboard.up('w');
    await page.keyboard.press('Space');
  }
  await expect(page.getByTestId('terr-c-drive-off')).toBeEnabled({ timeout: 5000 });
  const covered = await read();
  expect(covered.root.y).toBeLessThan(fixture.base.y - 8);
  expect(covered.camera.y).toBeLessThan(fixture.base.y - 3);
  await captureUi(page, info, 'quarry-cab-covered.png');
  await page.getByRole('button', { name: 'High view', exact: true }).click();
  await page.waitForTimeout(150);
  expect((await read()).camera.y).toBeGreaterThan(covered.camera.y + 1);
  await captureUi(page, info, 'quarry-cab-covered-high.png');
  await page.getByRole('button', { name: 'Chase', exact: true }).click();
  await page.getByTestId('terr-c-drive-off').click();
  await expect(page.getByTestId('terr-c-control')).toBeHidden();
  await expect(page.getByTestId('excavator-cab')).toBeHidden();
  const deployed = await read();
  expect(deployed.unit.quarryPlan).toEqual(fixture.plan);
  expect(deployed.site.globalPosition.y).toBeCloseTo(fixture.base.y, 3);
  expect(deployed.unit.terrC.work.y).toBeLessThan(fixture.base.y - 8);
  await expect
    .poll(async () => (await read()).removed, { timeout: 45000 })
    .toBeGreaterThan(deployed.removed + 0.01);
  const working = await read();
  expect(working.worker.completed).toBeGreaterThan(deployed.worker.completed);
  expect(working.worker.failed).toBe(0);
  expect(working.unit.excavationScoop?.center.z).toBeGreaterThan(fixture.base.z + 35);
  expect(working.unit.quarryPlan.base).toEqual(fixture.base);
  await captureUi(page, info, 'quarry-lower-work.png');
  await page.getByRole('tab', { name: 'Manage', exact: true }).click();
  await page.getByTestId('quarry-boundary').click();
  await expect(page.getByTestId('quarry-editor')).toBeVisible();
  const plannedDepth = Number(await page.getByTestId('quarry-estimate').locator('b').first().innerText().then(text => text.replace(/[^0-9.]/g, '')));
  expect(plannedDepth).toBeGreaterThan(9);
  await captureUi(page, info, 'quarry-working-depth-estimate.png');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
  fs.writeFileSync(
    info.outputPath('quarry-drive.json'),
    JSON.stringify(
      {
        fixture:
          'Preworked real CSG graded columns. Actual W input, floor navigation, local work-position transaction with fixed home, then powered fresh quarry work.',
        start,
        covered,
        deployed,
        working,
        errors,
      },
      null,
      2
    )
  );
});
