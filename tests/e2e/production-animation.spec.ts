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
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [printer, refinery, pump, tank, wind]);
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
        frame: w.scene.getFrameId(),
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
  const parked = await page.evaluate(async () => {
    const bm = '/src/models/building/BuildingModel.ts',
      br = '/src/models/building/BuildRegistry.ts',
      rp = '/src/models/building/ProductionRig.ts';
    const { createBuildingModel } = await import(bm),
      { BuildRegistry } = await import(br),
      { printArmFor } = await import(rp);
    const w = window as any,
      preview = await createBuildingModel(
        BuildRegistry.getById('replicator_01'),
        'preview_animation_qa',
        w.scene
      );
    const rig = printArmFor(preview),
      V = rig.root.position.constructor;
    const tip = V.TransformCoordinates(new V(0, -0.33, 0), rig.wrist.computeWorldMatrix(true));
    const local = V.TransformCoordinates(
      tip,
      rig.root.parent.computeWorldMatrix(true).clone().invert()
    );
    const result = {
      source: preview.metadata.modelSource,
      tip: local.asArray(),
      sparks: rig.sparks.isEnabled(),
    };
    w.animationQA.preview = preview;
    preview.position.copyFrom(
      w.scene.getTransformNodeByName('placed_' + w.animationQA.printer + '_root').position
    );
    preview.position.z -= 2;
    return result;
  });
  expect(parked.source).toBe('prefab');
  expect(parked.tip[0]).toBeCloseTo(0.248, 3);
  expect(parked.tip[1]).toBeCloseTo(1.17, 3);
  expect(parked.tip[2]).toBeCloseTo(0, 3);
  expect(parked.sparks).toBe(false);
  await page.evaluate(() => {
    const w = window as any,
      q = w.animationQA,
      preview = q.preview,
      camera = w.scene.getCameraByName('defaultCamera');
    camera.setTarget(preview.position.clone().addInPlaceFromFloats(0, 1.05, 0));
    camera.alpha = -Math.PI / 2 - 0.45;
    camera.beta = 1.12;
    camera.radius = innerWidth < 500 ? 4.5 : 3.2;
    w.scene.activeCamera = camera;
  });
  await page.waitForTimeout(200);
  await captureUi(page, info, 'printer-prefab-preview.png');
  await page.evaluate(() => {
    (window as any).animationQA.preview.dispose(false);
  });
  const first = await sample();
  await expect
    .poll(
      async () => {
        const moved = await sample();
        return {
          states: moved.states,
          rendered: moved.frame > first.frame,
          mechanismsMoved: moved.phases.every(
            (phase: number, i: number) => phase > first.phases[i]
          ),
          wristMoved: JSON.stringify(moved.wrist) !== JSON.stringify(first.wrist),
        };
      },
      { timeout: 8000 }
    )
    .toEqual({
      states: ['active', 'active', 'active'],
      rendered: true,
      mechanismsMoved: true,
      wristMoved: true,
    });
  const moved = await sample();
  await info.attach('initial-motion', {
    body: JSON.stringify({ first, moved }, null, 2),
    contentType: 'application/json',
  });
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
  await page.evaluate(async () => {
    const { m, printer, refinery, pump } = (window as any).animationQA;
    for (const id of [printer, refinery, pump]) await m.toggleMachineEnabled(id);
  });
  await expect
    .poll(sample)
    .toMatchObject({ states: ['paused', 'paused', 'paused'], sparks: false });
  const paused = await sample();
  await page.waitForTimeout(350);
  expect((await sample()).phases).toEqual(paused.phases);
  await view('printer');
  await captureUi(page, info, 'printer-paused.png');
  await page.evaluate(async () => {
    const { m, printer, refinery, pump } = (window as any).animationQA;
    for (const id of [printer, refinery, pump]) await m.toggleMachineEnabled(id);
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
  await page.evaluate(async () => {
    const { m, wind } = (window as any).animationQA;
    await m.toggleMachineEnabled(wind);
  });
  await expect.poll(async () => (await sample()).states).toEqual(['active', 'active', 'unpowered']);
  await view('pump');
  await captureUi(page, info, 'pump-unpowered.png');
  await page.evaluate(async () => {
    const { m, wind, c, tank, capacity } = (window as any).animationQA;
    await m.toggleMachineEnabled(wind);
    if (!(await c.edit((d: any) => { d.stored[tank] = capacity; }))) throw Error(c.message);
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

test('print models reuse prefab and procedural sources and a direct refinery pump runs during credit accumulation', async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== 'desktop',
    'Source and throughput check is independent of viewport.'
  );
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 60000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const models = await page.evaluate(async () => {
    const path = '/src/services/PrintedItem.ts',
      { createPrintedItem } = await import(path),
      w = window as any;
    const result = [];
    for (const id of ['pickaxe', 'water_extractor_kit', 'iron']) {
      const model = await createPrintedItem(id, w.scene);
      result.push({
        id,
        ...model.metadata,
        interactive: model.getChildMeshes().some((m: any) => m.isPickable || m.checkCollisions),
      });
      model.dispose(false);
    }
    return result;
  });
  expect(models).toMatchObject([
    { id: 'pickaxe', fallback: false, interactive: false },
    { id: 'water_extractor_kit', fallback: false, interactive: false },
    { id: 'iron', fallback: true, interactive: false },
  ]);
  for (const model of models)
    expect(Math.max(model.width, model.height, model.depth)).toBeCloseTo(0.42, 3);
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
      { surveySite } = await import(ip),
      w = window as any,
      d = w.__GAME_DEBUG__;
    const pump = d.placeBuildingNearPlayer('water_extractor_01', 3, 6),
      well = b.placedBuildings.find((s: any) => s.id === pump);
    for (let i = 0; i < 6 && surveySite(well, c.data.spent, c.waterContext()).left < 10; i++)
      well.position.x += 12;
    const foot = w.scene.meshes.find((n: any) => n.name.startsWith('playerFoot_')),
      dx = well.position.x - foot.position.x;
    const refinery = d.placeBuildingNearPlayer('refinery_01', dx + 4, 6),
      wind = d.placeBuildingNearPlayer('wind_turbine_01', dx, 16);
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [pump, refinery, wind]);
    await p.load();
    if (
      !(await p.transact(({ production }: any) => {
        production.units[refinery] = {
          stock: { regolith: 30 },
          recipeId: 'refine_iron',
          batches: 1,
          progress: 0,
          refinery: { goal: 'iron', auto: false, allowRegolith: true },
        };
        production.lines = [
          {
            id: 'direct-water',
            sections: 1,
            fast: false,
            kind: 'pipe',
            from: pump,
            to: refinery,
            item: 'water',
            bends: [],
            reserve: 0,
            paused: false,
            progress: 0,
          },
        ];
        return '';
      }))
    )
      throw Error(p.message);
    w.directQA = { pump, refinery, p, m, c };
  });
  const sample = () =>
    page.evaluate(() => {
      const w = window as any,
        q = w.directQA,
        drive = w.scene.getTransformNodeByName('placed_' + q.pump + '_pump_drive');
      return {
        credit: q.p.data.units[q.pump]?.waterExtractionCredit ?? 0,
        state: drive?.metadata?.mechanismActivity,
        phase: drive?.metadata?.mechanismPhase,
        water: q.p.data.units[q.refinery]?.stock.water ?? 0,
        produced: q.c.data.waterProduced[q.pump] ?? 0,
      };
    });
  await expect.poll(sample, { timeout: 20000 }).toMatchObject({ state: 'active' });
  const first = await sample();
  await page.waitForTimeout(200);
  const next = await sample();
  expect(next.phase).toBeGreaterThan(first.phase);
  await expect.poll(sample, { timeout: 20000 }).toMatchObject({ water: 1, produced: 1 });
  await info.attach('direct-pump-and-models', {
    body: JSON.stringify({ models, first, next, delivered: await sample() }, null, 2),
    contentType: 'application/json',
  });
});
