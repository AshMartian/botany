import { writeFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { ready } from './helpers/excavatorReview';

test('drive a graded mine heading, hand over to guidance and ship a physical load to storage', async ({
  page,
}, info) => {
  test.setTimeout(process.env.BORER_SHIFT ? 540000 : 360000);
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log('Page error', e.message);
  });
  const shot = async (name: string) => {
    await page.screenshot({ path: info.outputPath(name + '.jpg'), quality: 94 });
  };
  // Optional back-to-back frames from the renderer, before HUD composition.
  async function frames(name: string) {
    if (!process.env.BORER_FRAMES) return;
    const samples = await page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const scene = (window as any).scene;
          const canvas = scene.getEngine().getRenderingCanvas();
          const frames: string[] = [];
          const handle = scene.onAfterRenderObservable.add(() => {
            frames.push(canvas.toDataURL('image/jpeg', 0.95).split(',')[1]);
            if (frames.length === 6) {
              scene.onAfterRenderObservable.remove(handle);
              resolve(frames);
            }
          });
        })
    );
    await Promise.all(
      samples.map((base64, i) =>
        writeFile(info.outputPath(name + '-' + i + '.jpg'), base64, 'base64')
      )
    );
  }
  // Stage a level-seven fleet, refined inputs, wired workshop and scanner survey.
  // Sloping ground continues consistently over every streamed boundary.
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) => {
    const z = Number(
      route
        .request()
        .url()
        .match(/patch_(\d+)_/)?.[1]
    );
    const body = Buffer.alloc(128 * 128 * 2);
    for (let i = 0; i < 128 ** 2; i++) {
      const rise = Math.max(
        0,
        Math.min(1, (z * 128 + (Math.floor(i / 128) * 128) / 127 - 3752) / 13)
      );
      body.writeUInt16LE(32768 + Math.round(1100 * rise * rise * (3 - 2 * rise)), i * 2);
    }
    return route.fulfill({ body, contentType: 'application/octet-stream' });
  });
  async function start() {
    await page.goto('/?quality=' + (process.env.BORER_QUALITY || 'balanced'));
    await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);
    await expect(page.locator('#loading_overlay')).toBeHidden();
  }
  await start();
  const fixture = await page.evaluate(async () => {
    const w = window as any,
      debug = w.__GAME_DEBUG__;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const p = stores.get('production'),
      colony = stores.get('colony'),
      buildings = stores.get('building');
    const model = async (name: string) => import('/src/models/' + name + '.ts');
    const world = (await model('terrain/WorldManager')).default,
      origin = world.getGlobalPlayerPosition();
    const { candidatesNear, newOreState, discoverOre } = await model('terrain/UndergroundOre');
    const { starterLine } = await model('machines/FactoryStarters');
    const { ingredientId } = await model('machines/FactoryBays');
    const line = starterLine('borer');
    const { productionItem, unitFor } = await model('machines/Production');
    const inv = '/src/stores/inventoryStore.ts';
    const { planInventoryAddition } = await import(inv);
    const foot = w.scene.getMeshByName('playerFoot_' + stores.get('player').selfPlayerId).position;
    const top = (x: number, z: number) =>
      w.terrainManager.sampleHeightAtEngine(x - origin.x, z - origin.z)?.y ?? null;
    const found = candidatesNear({ x: origin.x, y: foot.y, z: origin.z }, 48, top);
    const target = found.find(
      (d: any) => d.center.x > origin.x && d.center.x < origin.x + 19 && d.center.z > origin.z + 28
    );
    if (!target) throw Error('No nearby subsurface target');
    const x = target.center.x - origin.x - foot.x + 1;
    const add = (key: string, dx: number, dz: number) =>
      debug.placeBuildingNearPlayer(key, x + dx, dz);
    const id = add('excavator_01', 0, 0),
      truck = add('hauler_01', 8, 5),
      depot = add('storage_depot_01', 17, 0);
    add('wind_turbine_01', -5, -10);
    add('wind_turbine_01', 7, -10);
    add('rover_pad_01', 16, -9);
    const floor = add('industrial_factory_01', -14, -18);
    const generators = Array.from({ length: 7 }, (_, i) => add('solar_array_01', -31 + 6 * i, -34));
    for (const site of buildings.placedBuildings) {
      if (site.id === floor) site.factoryLayout = 1;
      site.anchorVersion = 2;
      site.globalPosition = world.toGlobal(site.position);
      const { x, y, z } = site.globalPosition;
      site.globalPosition = { x, y, z };
    }
    colony.data.levelCredit = (await model('ColonyLevels')).levelStart(7);
    colony.data.names[truck] = 'Mule';
    colony.data.names[depot] = 'Ridge stores';
    colony.save();
    if (
      !(await p.transact((d: any) => {
        // Keep the active surface quarry behind the dock until installation.
        // Otherwise its first bench can reach the future entrance while browsing.
        unitFor(d.production, id).excavationPlan = { mode: 'quarry', yaw: 180, pitch: 0 };
        d.production.ore = discoverOre(newOreState(), found);
        d.production.lines = generators.map((from) => ({
          id: from,
          from,
          to: floor,
          kind: 'wire',
          item: 'iron',
          bends: [],
          reserve: 0,
          fast: false,
          paused: false,
          progress: 0,
          sections: 1,
        }));
        for (const [part, n] of Object.entries(line.cost))
          d.items = planInventoryAddition(d.items, productionItem(ingredientId(part), n), 81).items;
        for (const [part, n] of Object.entries(line.inputs))
          unitFor(d.production, floor).stock[ingredientId(part)] = n;
        return '';
      }))
    )
      throw Error(p.message);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('game-buildings', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('placed-structures', 'readwrite');
      for (const site of buildings.placedBuildings)
        tx.objectStore('placed-structures').put(JSON.parse(JSON.stringify(site)));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    debug.openMachineMenu(id, 'excavator_01');
    return {
      id,
      floor,
      generators,
      truck,
      depot,
      target,
      level: colony.level,
      origin: origin.toString(),
      hill: top(target.center.x, target.center.z) - top(target.center.x, origin.z),
    };
  });
  console.log('District', fixture);
  const { id, truck, depot, target } = fixture;
  const state = () =>
    page.evaluate(
      ({ id, truck, depot }) => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        const p = stores.get('production'),
          cab = stores.get('borer'),
          t = p.data.units[truck],
          b = p.data.units[id]?.borer;
        const pt = b?.trail.at(-1);
        return {
          jobs: stores
            .get('quests')
            ?.objectives?.filter((q: any) => q.chapter === 'tunnel-boring' && q.complete)
            .map((q: any) => q.id),
          name: b?.status,
          msg: cab?.message || p.message,
          auto: b?.auto,
          truck: t?.status,
          cargo: t?.cargo,
          following: t?.motion?.bore?.distance,
          y: t?.motion?.position.y,
          portal: b?.trail[0]?.y,
          depth: pt ? pt.y - b.trail[0].y : undefined,
          n: b?.trail.length,
          heading: b?.heading,
          pitch: b?.pitch,
          drive: b?.driven,
          extracted: b?.extracted,
          stock: b?.stock,
          delivered: b?.delivered,
          spent: p.data.ore?.deposits[b?.targetId]?.spent,
          charge: t?.energyWh,
          charged: t?.chargedWh,
          store: p.data.units[depot]?.stock,
          volume: p.data.excavation?.removedVolume,
          charges: stores.get('inventory').items.filter((i: any) => i.id === 'borer_kit').length,
        };
      },
      { id, truck, depot }
    );
  const control = (key: string) => page.getByTestId('borer-' + key).first();
  try {
    expect((await state()).charges).toBe(0);
    await control('panel')
      .getByRole('button', { name: /TBM-1 · Tunnel borer/ })
      .click();
    await expect(control('install')).toHaveCount(0);
    await control('panel').scrollIntoViewIfNeeded();
    await shot('00-a-dock');
    await control('project').click();
    await expect(page.getByTestId('quest-journal')).toBeVisible();
    await page.getByTestId('quest-row-borer-kit').click();
    await shot('00-a-journal');
    await page.getByRole('button', { name: 'Open factory', exact: true }).click();
    const starter = page.getByTestId('factory-starter').first();
    await expect(starter.getByTestId('install-line')).toBeDisabled();
    await expect(starter).toContainText('Reach level 8');
    await page.evaluate(async () => {
      const path = '/src/models/ColonyLevels.ts';
      const colony = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('colony');
      colony.data.levelCredit = (await import(path)).levelStart(8);
      colony.save();
    });
    await expect(starter.getByTestId('install-line')).toBeEnabled();
    await starter.scrollIntoViewIfNeeded();
    await expect(starter).toContainText('79.5');
    await shot('00-line');
    await starter.getByTestId('install-line').click();
    await expect(page.getByTestId('factory-bays').first()).toContainText('4 / 6 fitted');
    // Run only the wired factory clock at speed. Use the same dispatch,
    // wear, batch, belt and stock accounting as player-time production.
    const jobs = await page.evaluate(async ({ floor, generators }) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const p = stores.get('production');
      const sites = stores
        .get('building')
        .placedBuildings.filter((s: any) => s.id === floor || generators.includes(s.id));
      const model = async (name: string) => import('/src/models/machines/' + name + '.ts');
      const { dispatchFactoryEnergy } = await model('FactoryEnergy');
      const { advanceProduction } = await model('Production');
      const ok = await p.transact(({ production: s }: any) => {
        for (let t = 0; t < 220; t++) {
          const power = dispatchFactoryEnergy(s, sites, {});
          advanceProduction(
            s,
            sites,
            () => 1,
            {},
            undefined,
            undefined,
            stores.get('colony').level,
            power.gridEfficiency,
            power
          );
        }
        return '';
      });
      if (!ok) throw Error(p.message);
      const u = p.data.units[floor];
      if (!u.stock.borer_kit) throw Error(JSON.stringify(u));
      return p.data.completed;
    }, fixture);
    console.log('Completed batches', jobs);
    await page.getByTestId('factory-bay-1').first().click();
    const collect = page.getByTestId('factory-collect-borer_kit').first();
    await collect.scrollIntoViewIfNeeded();
    await shot('00-pickup');
    await collect.click();
    await expect.poll(async () => (await state()).charges).toBe(1);
    await page.evaluate(
      (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
      id
    );
    await control('target').selectOption(target.id);
    await control('install').click();
    await expect(control('enter')).toBeVisible({ timeout: 4000 });
    await expect(page.getByTestId('building-extraction-status')).toBeHidden();
    await expect(page.getByTestId('building-borer-status')).toContainText('Surface work paused');
    await control('truck').selectOption(truck);
    await control('store').selectOption(depot);
    await control('follow').click();
    await expect(control('dispatch')).toBeVisible({ timeout: 4500 });
    await control('panel').scrollIntoViewIfNeeded();
    await shot('01-order');
    await control('enter').click();
    await expect(control('cab')).toBeVisible();
    expect((await state()).charges).toBe(0);
    await page.waitForTimeout(500);
    await shot('02-portal');
    await page.keyboard.press('t');
    await expect(control('cab')).toContainText('three manual cuts');
    expect((await state()).auto).toBe(false);
    for (let i = 0; i < 8; i++) await page.keyboard.press('f');
    await page.keyboard.press('a');
    await page.keyboard.down('w');
    await expect.poll(async () => (await state()).n, { timeout: 10000 }).toBeGreaterThan(3);
    await page.keyboard.up('w');
    await page.keyboard.press('Space');
    const lower = await state();
    console.log('Downhill', lower);
    if (lower.depth === undefined) throw Error('Missing borer at downhill checkpoint');
    expect(lower.depth).toBeLessThan(-0.4);
    expect(lower.heading).toBeGreaterThan(340);
    for (let i = 0; i < 14; i++) await page.keyboard.press('r');
    await page.keyboard.press('d');
    await page.keyboard.down('w');
    await expect
      .poll(async () => (await state()).n, { timeout: 10000 })
      .toBeGreaterThan(lower.n + 2);
    await page.keyboard.up('w');
    await page.keyboard.press('Space');
    const up = await state();
    console.log('Uphill', up);
    expect(up.depth).toBeGreaterThan(lower.depth);
    await shot('03-grade');
    await page.keyboard.press('t');
    await expect.poll(async () => (await state()).auto, { timeout: 5000 }).toBe(true);
    await expect.poll(async () => (await state()).n, { timeout: 20000 }).toBeGreaterThan(10);
    await shot('04-cutter');
    await frames('04-chips');
    await page.keyboard.press('v');
    await expect
      .poll(async () => (await state()).following ?? 0, { timeout: 42000 })
      .toBeGreaterThan(15);
    await page.waitForTimeout(850);
    await shot('05-follow');
    await frames('05-approach');
    await expect
      .poll(async () => (await state()).cargo?.quantity ?? 0, { timeout: 22000 })
      .toBeGreaterThan(0);
    const loaded = await state();
    expect(loaded.following).toBeGreaterThan(10);
    expect(loaded.delivered).toEqual(0);
    expect(loaded.jobs).toHaveLength(7);
    expect(loaded.jobs).not.toContain('borer-freight');
    await shot('05-load');
    await page.keyboard.press('v');
    await shot('05-pass');
    await page.keyboard.press('Escape');
    await expect(control('cab')).toBeHidden();
    await start();
    const resumed = await state();
    expect(resumed.auto).toBe(true);
    expect(resumed.cargo?.quantity).toBe(loaded.cargo.quantity);
    console.log('Reloaded inside tunnel', resumed);
    await page.evaluate(
      async (speed) => {
        const s = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('production');
        const tick = s.tick;
        let running = false;
        s.tick = async (nav: any) => {
          if (running) return;
          running = true;
          try {
            for (let i = 0; i < speed; i++) await tick(nav);
          } finally {
            running = false;
          }
        };
      },
      process.env.BORER_SHIFT ? 24 : 6
    );
    await expect
      .poll(
        async () => {
          const t = await state();
          console.log('Return', t.truck, t.following, t.cargo?.quantity, t.delivered);
          return t.delivered;
        },
        { timeout: 65000, intervals: [500, 1000, 2000] }
      )
      .toBeGreaterThan(0);
    const after = await state();
    expect(after.extracted).toBeGreaterThan(0);
    expect(after.jobs).toHaveLength(8);
    expect(after.jobs).toContain('borer-freight');
    expect(after.extracted).toEqual(
      after.delivered + (after.stock.iron_ore ?? 0) + (after.cargo?.quantity ?? 0)
    );
    expect(Object.values(after.store).reduce((a: any, b: any) => a + b, 0)).toBe(after.delivered);
    expect(after.volume).toBeGreaterThan(100);
    await page.evaluate(
      (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
      id
    );
    await control('panel').scrollIntoViewIfNeeded();
    await shot('06-delivery');
    await expect
      .poll(async () => (await state()).delivered, { timeout: 65000 })
      .toBeGreaterThan(after.delivered);
    if (process.env.BORER_SHIFT) {
      await expect
        .poll(
          async () => {
            const shift = await state();
            console.log(
              'Shift',
              shift.name,
              shift.truck,
              shift.extracted,
              shift.delivered,
              shift.charge
            );
            return shift.delivered;
          },
          { timeout: 250000, intervals: [2000, 4000] }
        )
        .toEqual(target.capacity);
      const empty = await state();
      expect(empty.auto).toBe(false);
      expect(empty.spent).toBe(target.capacity);
      expect(empty.store.iron_ore).toBe(target.capacity);
      expect(empty.charged).toBeGreaterThan(0);
      await control('panel').scrollIntoViewIfNeeded();
      await shot('07-exhausted');
    }
    await start();
    const restored = await state();
    expect(restored.n).toBeGreaterThanOrEqual(after.n);
    expect(restored.delivered).toBeGreaterThanOrEqual(after.delivered);
    expect(restored.charges).toBe(0);
    if (process.env.BORER_SHIFT) {
      expect(restored.store.iron_ore).toBe(target.capacity);
      await page.evaluate(
        (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
        id
      );
      await control('release').click();
      await expect(control('dispatch')).toBeHidden();
      await control('enter').click();
      await expect(control('cab')).toBeVisible();
      await page.keyboard.down('s');
      await expect.poll(async () => (await state()).n, { timeout: 65000 }).toBe(1);
      await page.keyboard.up('s');
      await page.keyboard.press('Escape');
      await page.evaluate(
        (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
        id
      );
      await page.getByRole('button', { name: 'Recover kit and resume surface work' }).click();
      await expect.poll(async () => (await state()).charges).toBe(1);
      const recovered = await state();
      expect(recovered.store.iron_ore).toBe(target.capacity);
      expect(recovered.n).toBeUndefined();
      await expect(control('target')).toHaveValue('');
      expect(recovered.volume).toBeGreaterThanOrEqual(restored.volume);
      expect(recovered.jobs).toHaveLength(8);
      await shot('08-recovered');
    }
    expect(errors).toEqual([]);
  } finally {
    console.log('Final', await state().catch(() => null));
  }
});
