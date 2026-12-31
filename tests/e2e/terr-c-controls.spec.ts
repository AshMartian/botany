import { test, expect } from '@playwright/test';
import { ready } from './helpers/excavatorReview';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import fs from 'node:fs/promises';
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'playerGlobalPosition',
      JSON.stringify({ position: { x: 3744 / 18432, z: 3744 / 9216 }, timestamp: Date.now() })
    );
  });
});
test('unified controls preserve home, switch tools and deliver a real cut', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.log('PAGEERROR', e.message);
  });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=low');
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const id = await page.evaluate(async () => {
    const w = window as any,
      store = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    w.__GAME_DEBUG__.placeBuildingNearPlayer('wind_turbine_01', -12, -8);
    w.__GAME_DEBUG__.placeBuildingNearPlayer('wind_turbine_01', 12, -8);
    const id = w.__GAME_DEBUG__.placeBuildingNearPlayer('excavator_01', 0, 7);
    const world = (await import(/* @vite-ignore */ '/src/models/terrain/' + 'WorldManager.ts'))
        .default,
      b = store.get('building'),
      p = store.get('production');
    const origin = world.getGlobalPlayerPosition();
    for (const site of b.placedBuildings) {
      site.globalPosition = {
        x: site.position.x + origin.x,
        y: site.position.y,
        z: site.position.z + origin.z,
      };
      site.anchorVersion = 2;
    }
    await (
      await import('/scripts/qa/seed-sites.ts' as string)
    ).seedSites(
      b,
      b.placedBuildings.map((s: any) => s.id)
    );
    await p.transact(({ production }: any) => {
      production.units[id] = { stock: {}, progress: 0, batches: 0 };
      return '';
    });
    await store.get('terr-c-controls')?.choose('tracks');
    w.__GAME_DEBUG__.openMachineMenu(id, 'excavator_01');
    w.terrCQa = {
      id,
      home: JSON.parse(JSON.stringify(b.placedBuildings.find((s: any) => s.id === id))),
    };
    return id;
  });
  const read = () =>
    page.evaluate(() => {
      const w = window as any,
        s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s,
        p = s.get('production'),
        b = s.get('building'),
        u = p.data.units[w.terrCQa.id],
        root = w.scene.getTransformNodeByName('placed_' + w.terrCQa.id + '_root');
      return {
        home: b.placedBuildings.find((s: any) => s.id === w.terrCQa.id).globalPosition,
        original: w.terrCQa.home.globalPosition,
        unit: JSON.parse(JSON.stringify(u)),
        camera: w.scene.activeCamera.name,
        root: { x: root.position.x, y: root.position.y, z: root.position.z },
        cuts: Object.values(p.data.excavation?.patches ?? {}).flatMap((p: any) => p.cuts).length,
      };
    });
  await expect(page.getByTestId('drive-terr-c')).toBeVisible();
  await expect(page.getByTestId('arm-enter')).toHaveCount(0);
  await captureUi(page, info, 'inspector-entry.png');
  const count = await countUiClicks(page, !!info.project.use.hasTouch);
  const click = async (l: ReturnType<typeof page.getByRole>) =>
    info.project.use.hasTouch ? l.tap() : l.click();
  await click(page.getByTestId('drive-terr-c'));
  await expect(page.getByTestId('terr-c-control')).toBeVisible();
  await click(page.getByRole('tab', { name: 'Tracks', exact: true }));
  await expect(page.getByTestId('excavator-cab')).toBeVisible();
  const before = await read();
  if (info.project.use.hasTouch) {
    const button = page.getByRole('button', { name: 'Forward', exact: true }),
      box = await button.boundingBox();
    if (!box) throw Error('No forward');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 1 }],
    });
    await page.waitForTimeout(1000);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await page.keyboard.down('w');
    await page.waitForTimeout(1000);
    await page.keyboard.up('w');
  }
  await captureUi(page, info, 'tracks-moving.png');
  await click(page.getByRole('tab', { name: 'Dig', exact: true }));
  await expect(page.getByTestId('arm-fire')).toBeVisible();
  const parked = await read();
  expect(parked.home).toEqual(parked.original);
  expect(parked.unit.terrC).toBeTruthy();
  expect(
    Math.hypot(parked.unit.terrC.work.x - parked.home.x, parked.unit.terrC.work.z - parked.home.z)
  ).toBeGreaterThan(0.2);
  await click(page.getByTestId('arm-bore'));
  await expect(page.getByTestId('arm-fire')).toHaveText(/Advance drill/);
  await click(page.getByTestId('arm-bucket'));
  await expect(page.getByTestId('arm-fire')).toHaveText(/Scoop/);
  const heading = page.getByTestId('arm-heading'),
    slider = await heading.boundingBox();
  if (!slider) throw Error('No heading slider');
  if (info.project.use.hasTouch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: slider.x + slider.width * 0.5, y: slider.y + slider.height / 2, id: 1 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: slider.x + slider.width * 0.7, y: slider.y + slider.height / 2, id: 1 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await heading.focus();
    await page.keyboard.press('ArrowRight');
  }
  await expect(heading).not.toHaveValue('180');
  await heading.fill('180');
  await heading.dispatchEvent('input');
  await captureUi(page, info, 'dig-bucket.png');
  await click(page.getByTestId('arm-fire'));
  console.log('CUT_REQUEST', JSON.stringify(await read()));
  await expect
    .poll(async () => (await read()).cuts, { timeout: 60000 })
    .toBeGreaterThan(before.cuts);
  await expect
    .poll(async () => (await read()).unit.stock.regolith ?? 0, { timeout: 60000 })
    .toBeGreaterThan(0);
  await captureUi(page, info, 'dig-delivered.png');
  await click(page.getByRole('tab', { name: 'Tunnel borer', exact: true }));
  await expect(page.getByTestId('borer-panel')).toBeVisible();
  await captureUi(page, info, 'tunnel-setup.png');
  expect((await read()).unit.borer).toBeUndefined();
  await click(page.getByRole('button', { name: 'Return home', exact: true }));
  await expect.poll(async () => (await read()).unit.terrC, { timeout: 30000 }).toBeUndefined();
  await captureUi(page, info, 'home-returned.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terr-c-control')).toBeHidden();
  await expect(page.getByTestId('drive-terr-c')).toBeFocused();
  const clicks = await count.count();
  await count.stop();
  await fs.writeFile(
    info.outputPath('controls-report.json'),
    JSON.stringify({ id, clicks, before, parked, after: await read(), errors }, null, 2)
  );
  // Engineering fault injection: an unavailable mesh must leave a visible remedy and a working exit.
  await page.evaluate(
    (id) => window.scene.getTransformNodeByName('placed_' + id + '_root')!.setEnabled(false),
    id
  );
  await click(page.getByTestId('drive-terr-c'));
  await expect(page.getByTestId('terr-c-control-status')).toContainText('Move closer');
  await captureUi(page, info, 'dig-startup-failure.png');
  await page.keyboard.press('Escape');
  await page.evaluate(
    (id) => window.scene.getTransformNodeByName('placed_' + id + '_root')!.setEnabled(true),
    id
  );
  await click(page.getByTestId('drive-terr-c'));
  await expect(page.getByTestId('arm-fire')).toBeVisible();
  await click(page.getByRole('tab', { name: 'Tracks', exact: true }));
  await page.keyboard.down('w');
  await page.waitForTimeout(700);
  await page.keyboard.up('w');
  await page.evaluate(() => {
    const w = window as any,
      s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s,
      p = s.get('production');
    w.terrCQa.tick = p.tick;
    w.terrCQa.transact = p.transact;
    p.tick = async () => [];
    p.transact = async (...args: any[]) => {
      if (p.pending === 0) {
        p.message = 'Recall save failed · retry';
        return false;
      }
      return w.terrCQa.transact(...args);
    };
  });
  await click(page.getByRole('button', { name: 'Return home', exact: true }));
  await expect(page.getByTestId('terr-c-control-status')).toContainText('Recall save failed');
  await expect(page.getByRole('tab', { name: 'Tracks', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  console.log(
    'RECALL_FAILURE',
    await page.evaluate(() => ({
      control: (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('terr-c-controls').$state,
      camera: window.scene.activeCamera?.name,
    }))
  );
  await expect(page.getByRole('button', { name: 'Forward', exact: true })).toBeVisible();
  await captureUi(page, info, 'recall-save-failure.png');
  await page.evaluate(() => {
    const w = window as any,
      p = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s.get(
        'production'
      );
    p.tick = w.terrCQa.tick;
    p.transact = w.terrCQa.transact;
  });
  await click(page.getByRole('button', { name: 'Return home', exact: true }));
  await expect.poll(async () => (await read()).unit.terrC, { timeout: 30000 }).toBeUndefined();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('explains an obstructed nearby ore approach and keeps it visible above scrolling content', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=low');
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const setup = await page.evaluate(async () => {
    const mod = async (p: string) => import('/src/' + p + '.ts');
    const debug = (window as any).__GAME_DEBUG__,
      b = (await mod('stores/buildingStore')).useBuildingStore(),
      p = (await mod('stores/productionStore')).useProductionStore(),
      m = (await mod('stores/machineStore')).useMachineStore();
    const world = (await mod('models/terrain/WorldManager')).default;
    debug.placeBuildingNearPlayer('wind_turbine_01', -12, -9);
    debug.placeBuildingNearPlayer('wind_turbine_01', 12, -9);
    const id = debug.placeBuildingNearPlayer('excavator_01', 0, 8),
      site = b.placedBuildings.find((s: any) => s.id === id);
    const origin = world.getGlobalPlayerPosition();
    for (const s of b.placedBuildings) {
      s.globalPosition = {
        x: s.position.x + origin.x,
        y: s.position.y,
        z: s.position.z + origin.z,
      };
      s.anchorVersion = 2;
    }
    const anchor = (await mod('services/ExcavationRoots')).excavationSitePoint(site);
    const ore = await mod('models/terrain/UndergroundOre');
    const candidate = ore
      .candidatesNear(anchor, 48, () => anchor.y)
      .find((d: any) => {
        const h = Math.hypot(d.center.x - anchor.x, d.center.z - anchor.z);
        return h >= 8 && h <= 20;
      });
    if (!candidate) throw Error('No nearby ore fixture');
    await p.transact(({ production }: any) => {
      production.ore = ore.discoverOre(ore.newOreState(), [candidate]);
      production.units[id] = { stock: {}, batches: 0, progress: 0, oreDepositId: candidate.id };
      return '';
    });
    const pose = (await mod('models/machines/OreDrill')).drillPose(
      site,
      candidate,
      p.data.units[id]
    );
    const blocker = debug.placeBuildingNearPlayer('storage_depot_01', 30, 0),
      bs = b.placedBuildings.find((s: any) => s.id === blocker),
      q = pose.at(0.7);
    bs.position = { ...q };
    bs.globalPosition = { x: q.x + origin.x, y: q.y, z: q.z + origin.z };
    bs.anchorVersion = 2;
    await (
      await import('/scripts/qa/seed-sites.ts' as string)
    ).seedSites(
      b,
      b.placedBuildings.map((s: any) => s.id)
    );
    debug.openMachineMenu(id, 'excavator_01');
    return { id, blocker, vein: candidate.id };
  });
  await expect(page.getByTestId('terr-c-status')).toContainText(
    'Shaft approach blocked by Storage'
  );
  const pinned = page.getByTestId('terr-c-status');
  expect(await pinned.evaluate((e) => !!e.closest('.inspector-content'))).toBe(false);
  await expect
    .poll(() =>
      page.evaluate(() => window.scene.meshes.filter((m) => m.metadata?.terrCOreOverlay).length)
    )
    .toBeGreaterThan(1);
  await captureUi(page, info, 'ore-blocked-entry.png');
  await page.locator('.inspector-content').evaluate((e) => (e.scrollTop = e.scrollHeight));
  await expect(pinned).toBeInViewport();
  await captureUi(page, info, 'ore-blocked-scrolled.png');
  // Remove the labeled engineering obstruction; existing ore assignment and debits must remain.
  await page.evaluate(async ({ blocker }) => {
    const mod = async (p: string) => import('/src/' + p + '.ts');
    const b = (await mod('stores/buildingStore')).useBuildingStore();
    b.placedBuildings = b.placedBuildings.filter((s: any) => s.id !== blocker);
    const root = window.scene.getTransformNodeByName('placed_' + blocker + '_root');
    root?.dispose();
  }, setup);
  await expect(pinned).not.toContainText('blocked by Storage');
  await expect
    .poll(() =>
      page.evaluate(async (id) => {
        const p = (await import('/src/stores/' + 'productionStore.ts')).useProductionStore();
        return p.data.units[id].drill?.travel ?? 0;
      }, setup.id)
    )
    .toBeGreaterThan(0);
  await captureUi(page, info, 'ore-clear-approach.png');
  expect(errors).toEqual([]);
});

test('installed tunnel controls retain target settings and configure real hauling through the shared Drive screen', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/?quality=low');
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const fixture = await page.evaluate(async () => {
    const mod = async (p: string) => import('/src/' + p + '.ts'),
      debug = (window as any).__GAME_DEBUG__;
    const b = (await mod('stores/buildingStore')).useBuildingStore(),
      p = (await mod('stores/productionStore')).useProductionStore(),
      c = (await mod('stores/terrCControlStore')).useTerrCControlStore();
    debug.placeBuildingNearPlayer('wind_turbine_01', -14, -10);
    debug.placeBuildingNearPlayer('wind_turbine_01', 14, -10);
    const id = debug.placeBuildingNearPlayer('excavator_01', 0, 8),
      truck = debug.placeBuildingNearPlayer('hauler_01', -12, 8),
      storage = debug.placeBuildingNearPlayer('storage_depot_01', -23, 8);
    const world = (await mod('models/terrain/WorldManager')).default,
      origin = world.getGlobalPlayerPosition();
    for (const s of b.placedBuildings) {
      s.globalPosition = {
        x: s.position.x + origin.x,
        y: s.position.y,
        z: s.position.z + origin.z,
      };
      s.anchorVersion = 2;
    }
    await (
      await import('/scripts/qa/seed-sites.ts' as string)
    ).seedSites(
      b,
      b.placedBuildings.map((s: any) => s.id)
    );
    const site = b.placedBuildings.find((s: any) => s.id === id),
      anchor = (await mod('services/ExcavationRoots')).excavationSitePoint(site),
      ore = await mod('models/terrain/UndergroundOre'),
      deposits = ore.candidatesNear(anchor, 48, () => anchor.y).slice(0, 2),
      { newBorer } = await mod('models/machines/Borer');
    await p.transact(({ production }: any) => {
      production.ore = ore.discoverOre(ore.newOreState(), deposits);
      production.units[id] = {
        stock: {},
        progress: 0,
        batches: 0,
        borer: newBorer({ ...anchor, z: anchor.z - 6, y: anchor.y - 0.5 }, 0),
      };
      return '';
    });
    await c.choose('tunnel');
    debug.openMachineMenu(id, 'excavator_01');
    return { id, truck, storage, target: deposits[0].id };
  });
  const click = async (l: ReturnType<typeof page.getByRole>) =>
    info.project.use.hasTouch ? l.tap() : l.click();
  const count = await countUiClicks(page, !!info.project.use.hasTouch);
  await click(page.getByTestId('drive-terr-c'));
  await expect(page.getByTestId('borer-cab')).toBeVisible();
  await click(page.getByTestId('borer-camera'));
  await expect(page.getByTestId('borer-camera')).toContainText('Front view');
  await captureUi(page, info, 'tunnel-installed.png');
  await click(page.getByRole('button', { name: /Target and hauling/ }));
  await click(page.getByTestId('borer-camera'));
  await expect(page.getByTestId('borer-camera')).toContainText('Rear view');
  const picker = page.getByTestId('borer-target');
  await picker.selectOption(fixture.target);
  const read = () =>
    page.evaluate(async (id) => {
      const mod = async (p: string) => import('/src/' + p + '.ts'),
        p = (await mod('stores/productionStore')).useProductionStore(),
        cab = (await mod('stores/borerStore')).useBorerStore();
      return {
        rig: JSON.parse(JSON.stringify(p.data.units[id].borer)),
        active: cab.activeId,
        heading: cab.heading,
        throttle: cab.throttle,
        truck: p.data.units[p.data.units[id].borer?.truckId ?? ''],
      };
    }, fixture.id);
  await expect.poll(async () => (await read()).rig.targetId).toBe(fixture.target);
  await page.getByTestId('borer-truck').selectOption(fixture.truck);
  await page.getByTestId('borer-store').selectOption(fixture.storage);
  await expect(page.getByTestId('borer-follow')).toBeEnabled();
  await click(page.getByTestId('borer-follow'));
  await expect.poll(async () => (await read()).rig.truckId).toBe(fixture.truck);
  expect((await read()).truck.destinationId).toBe(fixture.storage);
  await captureUi(page, info, 'tunnel-hauling-assigned.png');
  await click(page.getByRole('button', { name: /Target and hauling/ }));
  const heading = (await read()).heading;
  await click(page.getByTestId('borer-right'));
  await expect.poll(async () => (await read()).heading).not.toBe(heading);
  await click(page.getByRole('tab', { name: 'Dig', exact: true }));
  await expect(page.getByTestId('terr-c-control')).toContainText('Recover the tunnel-borer kit');
  expect((await read()).active).toBe('');
  expect((await read()).throttle).toBe(0);
  await click(page.getByRole('tab', { name: 'Tunnel borer', exact: true }));
  await expect(page.getByTestId('borer-cab')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('terr-c-control')).toBeHidden();
  await click(page.getByTestId('drive-terr-c'));
  await expect(page.getByRole('tab', { name: 'Tunnel borer', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await click(page.getByRole('button', { name: /Target and hauling/ }));
  await expect(picker).toHaveValue(fixture.target);
  await captureUi(page, info, 'tunnel-reopened.png');
  const clicks = await count.count();
  await count.stop();
  await fs.writeFile(
    info.outputPath('installed-report.json'),
    JSON.stringify({ fixture, clicks, state: await read(), errors }, null, 2)
  );
  await click(page.getByTestId('terr-c-drive-off'));
  await click(page.getByRole('tab', { name: 'Manage', exact: true }));
  await captureUi(page, info, 'terr-c-manage.png');
  await page.evaluate(async () => {
    const mod = async (p: string) => import('/src/' + p + '.ts'),
      debug = (window as any).__GAME_DEBUG__,
      b = (await mod('stores/buildingStore')).useBuildingStore(),
      c = (await mod('stores/colonyStore')).useColonyStore();
    const id = debug.placeBuildingNearPlayer('industrial_factory_01', 26, 20),
      site = b.placedBuildings.find((s: any) => s.id === id),
      world = (await mod('models/terrain/WorldManager')).default;
    site.globalPosition = {
      x: site.position.x + world.getGlobalPlayerPosition().x,
      y: site.position.y,
      z: site.position.z + world.getGlobalPlayerPosition().z,
    };
    site.anchorVersion = 2;
    await (await import('/scripts/qa/seed-sites.ts' as string)).seedSites(b, [id]);
    const xp = (await mod('models/ColonyLevels')).levelStart(5);
    if (
      !(await c.edit((d: any) => {
        d.xp = xp;
      }))
    )
      throw Error('XP fixture failed');
    (await mod('stores/guidanceStore')).useGuidanceStore().openJournal('borer-workshop');
  });
  await expect(
    page.getByRole('button', { name: 'Open factory Connections', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open build menu', exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Blueprint resource requirements', exact: true })
  ).toHaveCount(0);
  await captureUi(page, info, 'workshop-existing-factory.png');
  await click(page.getByRole('button', { name: 'Open factory Connections', exact: true }));
  await expect(page.getByRole('tab', { name: 'Connections', exact: true })).toHaveAttribute(
    'aria-selected',
    'true'
  );
  await captureUi(page, info, 'workshop-connections.png');
  expect(errors).toEqual([]);
});
