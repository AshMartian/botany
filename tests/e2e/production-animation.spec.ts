import { expect, test } from '@playwright/test';
import { captureUi } from './helpers/uiAudit';

test('production drives articulated fabrication, refining and water extraction, then stops on standby and blockage', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 60000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(async () => {
    const bp = '/src/stores/buildingStore.ts',
      pp = '/src/stores/productionStore.ts',
      mp = '/src/stores/machineStore.ts',
      cp = '/src/stores/colonyStore.ts',
      ip = '/src/models/machines/Irrigation.ts';
    const b = (await import(bp)).useBuildingStore(),
      p = (await import(pp)).useProductionStore(),
      m = (await import(mp)).useMachineStore(),
      c = (await import(cp)).useColonyStore(),
      { surveySite } = await import(ip);
    const w = window as any,
      debug = w.__GAME_DEBUG__;
    const printer = debug.placeBuildingNearPlayer('replicator_01', -3, 6),
      refinery = debug.placeBuildingNearPlayer('refinery_01', 3, 6);
    let pump = debug.placeBuildingNearPlayer('water_extractor_01', 9, 6);
    const well = b.placedBuildings.find((s: any) => s.id === pump);
    for (let dx = 0; dx < 72; dx += 12) {
      if (surveySite(well, c.data.spent, c.waterContext()).left >= 10) break;
      well.position.x += 12;
    }
    const foot = w.scene.meshes.find((s: any) => s.name.startsWith('playerFoot_'));
    const tank = debug.placeBuildingNearPlayer(
      'water_tank_01',
      well.position.x - foot.position.x + 3,
      6
    );
    const wind = debug.placeBuildingNearPlayer('wind_turbine_01', 10, 18);
    await b.saveIrrigation([printer, refinery, pump, tank, wind]);
    await p.load();
    const ok = await p.transact(({ production }: any) => {
      production.units[printer] = {
        stock: { iron: 6 },
        recipeId: 'craft_wire',
        batches: 2,
        progress: 0,
      };
      production.units[refinery] = {
        stock: { iron_ore: 6 },
        recipeId: 'refine_iron_ore',
        batches: 2,
        progress: 0,
        refinery: { goal: 'iron', auto: false, allowRegolith: false },
      };
      return '';
    });
    if (!ok) throw Error(p.message);
    const upgrades = '/src/models/building/StructureUpgrades.ts';
    const capacity = (await import(upgrades)).tankCapacity(
      b.placedBuildings.find((s: any) => s.id === tank)
    );
    w.animationQA = { b, p, m, c, printer, refinery, pump, tank, wind, capacity };
  });
  const sample = () =>
    page.evaluate(() => {
      const w = window as any,
        q = w.animationQA;
      const root = (id: string) => w.scene.getTransformNodeByName('placed_' + id + '_root');
      const drive = (id: string, suffix: string) =>
        root(id)
          ?.getChildTransformNodes(false)
          .find((n: any) => n.name.endsWith(suffix));
      const arm = drive(q.printer, '_print_drive'),
        rotor = drive(q.refinery, '_refinery_drive'),
        pump = drive(q.pump, '_pump_drive');
      const mini = w.scene.getTransformNodeByName('print_preview_wire');
      const tip =
        arm &&
        root(q.printer)
          .getChildTransformNodes(false)
          .find((n: any) => n.name.endsWith('_print_wrist'));
      return {
        source: root(q.printer)?.metadata.modelSource,
        states: [
          arm?.metadata?.mechanismActivity,
          rotor?.metadata?.mechanismActivity,
          pump?.metadata?.mechanismActivity,
        ],
        phases: [
          arm?.metadata?.mechanismPhase,
          rotor?.metadata?.mechanismPhase,
          pump?.metadata?.mechanismPhase,
        ],
        mini: mini?.metadata,
        sparks: w.scene.meshes
          .find(
            (n: any) =>
              n.name.endsWith('_print_sparks') && n.parent?.isDescendantOf(root(q.printer))
          )
          ?.isEnabled(),
        stock: q.p.data.units[q.printer]?.stock,
        refined: q.p.data.units[q.refinery]?.stock.iron ?? 0,
        water: q.c.data.stored[q.tank] ?? 0,
        printFraction: arm?.metadata?.printFraction,
        wrist: tip?.getAbsolutePosition().asArray(),
      };
    });
  await expect.poll(sample, { timeout: 45000 }).toMatchObject({
    source: 'prefab',
    states: ['active', 'active', 'active'],
    mini: { itemId: 'wire', fallback: false },
    sparks: true,
  });
  const first = await sample();
  await page.waitForTimeout(500);
  const moved = await sample();
  moved.phases.forEach((phase: number, i: number) =>
    expect(phase).toBeGreaterThan(first.phases[i])
  );
  expect(moved.wrist).not.toEqual(first.wrist);
  async function view(key: string) {
    await page.evaluate((key) => {
      const w = window as any,
        q = w.animationQA,
        root = w.scene.getTransformNodeByName('placed_' + q[key] + '_root');
      const camera = w.scene.getCameraByName('defaultCamera');
      camera.setTarget(
        root.position.clone().addInPlaceFromFloats(0, key === 'pump' ? 1.7 : 1.05, 0)
      );
      camera.alpha = -Math.PI / 2 - 0.45;
      camera.beta = 1.12;
      camera.radius =
        (key === 'pump' ? 5.2 : key === 'refinery' ? 4.6 : 3.2) * (innerWidth < 500 ? 1.4 : 1);
      w.scene.activeCamera = camera;
    }, key);
    await page.waitForTimeout(200);
  }
  for (const key of ['printer', 'refinery', 'pump']) {
    await view(key);
    await captureUi(page, info, key + '-active.png');
  }
  await page.evaluate(() => {
    const { m, printer, refinery, pump } = (window as any).animationQA;
    for (const id of [printer, refinery, pump]) m.toggleMachineEnabled(id);
  });
  await expect
    .poll(sample)
    .toMatchObject({ states: ['paused', 'paused', 'paused'], sparks: false });
  const paused = await sample();
  await page.waitForTimeout(350);
  expect((await sample()).phases).toEqual(paused.phases);
  await view('printer');
  await captureUi(page, info, 'printer-paused.png');
  await page.evaluate(() => {
    const { m, printer, refinery, pump } = (window as any).animationQA;
    for (const id of [printer, refinery, pump]) m.toggleMachineEnabled(id);
  });
  await expect
    .poll(sample, { timeout: 35000 })
    .toMatchObject({ states: ['active', 'active', 'active'] });
  await expect.poll(async () => (await sample()).printFraction).toBeGreaterThan(0.45);
  await view('printer');
  await captureUi(page, info, 'printer-midprint.png');
  // Follow actual paid simulation output: two processors consume ingredients, water reaches the tank.
  await expect
    .poll(
      async () => {
        const s = await sample();
        return { wire: s.stock.wire ?? 0, iron: s.refined, water: s.water > 0 };
      },
      { timeout: 35000 }
    )
    .toMatchObject({ wire: 3, iron: 1, water: true });
  await page.evaluate(() => {
    const { m, wind } = (window as any).animationQA;
    m.toggleMachineEnabled(wind);
  });
  await expect.poll(async () => (await sample()).states).toEqual(['active', 'active', 'unpowered']);
  await view('pump');
  await captureUi(page, info, 'pump-unpowered.png');
  await page.evaluate(() => {
    const { m, wind, c, tank, capacity } = (window as any).animationQA;
    m.toggleMachineEnabled(wind);
    c.savePatch({ stored: { ...c.data.stored, [tank]: capacity } });
  });
  await expect.poll(async () => (await sample()).states[2]).toBe('idle');
  await page.evaluate(async () => {
    const { p, printer, refinery } = (window as any).animationQA;
    await p.transact(({ production }: any) => {
      production.units[printer].stock = {};
      production.units[refinery].stock = {};
      return '';
    });
  });
  await expect.poll(async () => (await sample()).states.slice(0, 2)).toEqual(['idle', 'idle']);
  const blocked = await sample();
  await page.waitForTimeout(300);
  expect((await sample()).phases.slice(0, 2)).toEqual(blocked.phases.slice(0, 2));
  expect((await sample()).sparks).toBe(false);
  await view('refinery');
  await captureUi(page, info, 'refinery-blocked.png');
  await info.attach('production-states', {
    body: JSON.stringify({ first, moved, paused, blocked }, null, 2),
    contentType: 'application/json',
  });
  expect(errors).toEqual([]);
});
