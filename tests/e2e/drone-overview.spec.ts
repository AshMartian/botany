import { expect, test } from '@playwright/test';
import { chooseWorldTool } from './helpers/construction';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test('drone models and their labels share one inspection target as a colony grows', async ({
  page,
  context,
  baseURL,
}, info) => {
  if (!baseURL) throw Error('Missing game URL');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const touch = !!info.project.use.hasTouch;
  const shot = (name: string) => captureUi(page, info, name + '.jpg', 94);
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 ** 2; i++) raw.writeUInt16LE(32768, 2 * i);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  // Start this prepared colony on the surface, past the first-landing atlas.
  await page.addInitScript(() => {
    localStorage.setItem('playerGlobalPosition', JSON.stringify({ position: { x: 0.2, z: 0.4 } }));
  });
  await page.goto('/?quality=balanced');
  await page.getByRole('button', { name: /^play/i }).first().click();
  await expect(page.locator('#loading_overlay')).toBeHidden({ timeout: 45000 });
  await page.waitForFunction(
    () =>
      window.scene?.meshes.some((m) => m.name.startsWith('playerFoot_')) &&
      window.terrainManager?.hasInitialized
  );

  // Real spawned meshes, two installed links, no work orders or active tracker.
  const extra = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building'),
      p = stores.get('production'),
      player = stores.get('player').selfPlayerId;
    const foot = window.scene.getMeshByName('playerFoot_' + player)!.position;
    const site = (id: string, blueprintId: string, x: number, z: number) => ({
      id,
      blueprintId,
      placedByPlayerId: player,
      position: {
        x: foot.x + x,
        y: window.terrainManager!.sampleHeightAtEngine(foot.x + x, foot.z + z)?.y ?? foot.y,
        z: foot.z + z,
      },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
    b.placedBuildings = [
      site('pump', 'water_extractor_01', -4, 4),
      site('tank', 'water_tank_01', 6, 4),
      site('solar', 'solar_array_01', -4, -5),
    ];
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, ['pump', 'tank', 'solar']);
    await p.load();
    const line = (kind: string, from: string, to: string) => ({
      id: kind,
      kind,
      from,
      to,
      reserve: 0,
      fast: false,
      bends: [],
      item: 'regolith',
      sections: 2,
      paused: false,
      progress: 0,
    });
    if (
      !(await p.transact(({ production }: any) => {
        production.lines = [line('pipe', 'pump', 'tank'), line('wire', 'solar', 'pump')];
        return '';
      }))
    )
      throw Error(p.message);
    b.enterWorldBuild();
    return [
      site('depot', 'storage_depot_01', 6, -4),
      site('lab', 'biology_lab_01', -10, 10),
      site('rep', 'replicator_01', 3, 11),
      site('dome', 'habitat_dome_01', 11, 11),
    ];
  });
  const ui = page.getByTestId('world-build-view'),
    inspector = page.getByTestId('building-inspector');
  const pin = (id: string) => ui.locator('[data-pin="' + id + '"]');
  const pump = pin('pump'),
    tank = pin('tank'),
    pipe = ui.locator('[data-route="pipe"]');
  const active = ui.locator('.pin:not(.muted)');
  const glow = () =>
    page.evaluate(() => [
      ...new Set(
        window.scene.meshes
          .filter((m) =>
            window.scene.effectLayers?.some((l) => l.name === 'drone-outline' && l.hasMesh(m))
          )
          .map((m) => m.metadata.buildingId)
      ),
    ]);
  await expect(ui).toHaveAttribute('data-camera', 'drone');
  // The same focus rule applies before and after the sixth projected target.
  await expect(active).toHaveCount(0);
  await expect(ui.locator('.leaders g')).toHaveCount(0);
  await shot('five');
  const grow = (sites: typeof extra) =>
    page.evaluate((sites) => {
      const b = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('building');
      b.placedBuildings = [...b.placedBuildings, ...sites];
    }, sites);
  await grow(extra.slice(0, 1));
  await expect(pump).toHaveCSS('opacity', '0');
  await expect(pump).toHaveCSS('pointer-events', 'none');
  await grow(extra.slice(1));
  await expect(ui.locator('.pin.muted')).toHaveCount(9);
  await expect(ui.locator('.leaders g')).toHaveCount(0);
  await expect(active).toHaveCount(0);
  await shot('dense');
  // Aim at the rendered water extractor, away from every HTML control.
  const target = await page.evaluate(() => {
    const scene = window.scene,
      camera = scene.activeCamera!,
      V = camera.position.constructor as any,
      M = camera.getWorldMatrix().constructor as any;
    const boxes = scene.meshes
      .filter(
        (m) => m.isEnabled() && m.isVisible && m.metadata?.buildingId === 'pump' && m.geometry
      )
      .map((m) => m.getBoundingInfo().boundingBox)
      .sort((a, b) => b.extendSizeWorld.length() - a.extendSizeWorld.length());
    for (const box of boxes) {
      const p = V.Project(
        box.centerWorld,
        M.Identity(),
        scene.getTransformMatrix(),
        camera.viewport.toGlobal(innerWidth, innerHeight)
      );
      if (!document.elementFromPoint(p.x, p.y)?.matches('.surface')) continue;
      const hit = scene.pick(
        p.x,
        p.y,
        (m) => m.isEnabled() && m.isVisible && !!(m.metadata?.buildingId || m.metadata?.siteLineId)
      );
      if (hit.pickedMesh?.metadata?.buildingId === 'pump') return { x: p.x, y: p.y };
    }
    throw Error('No unobstructed pump mesh');
  });
  const clicks = await countUiClicks(page, touch);
  if (!touch) {
    await page.mouse.move(target.x, target.y);
    await expect(pump).toHaveClass(/lit/);
    await expect.poll(glow).toEqual(['pump']);
    await expect(tank).toHaveClass(/linked/);
    await expect(pin('solar')).toHaveClass(/linked/);
    await expect(pipe).toHaveClass(/linked/);
    await expect(pin('depot')).toHaveCSS('pointer-events', 'none');
    await expect(active).toHaveCount(5);
    await expect(ui.locator('.leaders g')).toHaveCount(5);
    await expect(tank).toHaveCSS('opacity', '1');
    await shot('hover');
    await pump.hover();
    await expect.poll(glow).toEqual(['pump']);
    await expect(inspector).toBeHidden();
    expect(await clicks.count()).toBe(0);
    await pump.click();
  } else {
    const touch = await context.newCDPSession(page);
    const toggleTank = () =>
      page.evaluate(async () => {
        const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
          .$pinia._s;
        await stores.get('machine').toggleMachineEnabled('tank');
      });
    // Long names can wrap the route across two lines on a phone.
    await page.evaluate(() => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      const names = stores.get('colony').data.names;
      names.tank = 'Water Tank Western Plateau 12';
      names.pump = 'Terr-F Western Plateau 04';
    });
    await toggleTank();
    const hint = ui.locator('#drone-blockage');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [target] });
    await expect(hint).toContainText('Destination off');
    await expect(hint).toContainText('Enable Water Tank');
    await expect(inspector).toBeHidden();
    await expect
      .poll(() =>
        hint.evaluate((el) => {
          const warning = el.getBoundingClientRect();
          const flow = document.querySelector('.flow-toggle')!.getBoundingClientRect();
          return (
            warning.bottom <= flow.top ||
            warning.top >= flow.bottom ||
            warning.left >= flow.right ||
            warning.right <= flow.left
          );
        })
      )
      .toBe(true);
    await shot('press');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(hint).toBeHidden();
    await expect(inspector).toBeHidden();
    expect(await clicks.count()).toBe(1);
    await toggleTank();
    await page.touchscreen.tap(target.x, target.y);
  }
  await expect(inspector).toHaveAttribute('aria-label', /Terr-F/);
  await expect.poll(glow).toEqual(['pump']);
  const connectionLabel = inspector.getByRole('tab', { name: 'Connections' }).locator('span');
  expect(
    await connectionLabel.evaluate((label) => {
      const range = document.createRange();
      range.selectNodeContents(label);
      return range.getClientRects().length;
    })
  ).toBe(1);
  // Touch includes a preview hold and the separate tap to inspect.
  expect(await clicks.count()).toBe(touch ? 2 : 1);
  await shot('inspect');
  await inspector.getByLabel('Close building inspector').click();
  await expect(inspector).toBeHidden();
  await expect(pump).toHaveCSS('opacity', '0');
  await expect.poll(glow).toEqual([]);
  if (!touch) {
    await page.mouse.click(target.x, target.y);
    await expect(inspector).toHaveAttribute('aria-label', /Terr-F/);
    expect(await clicks.count()).toBe(3);
    await tank.click();
    await expect(inspector).toHaveAttribute('aria-label', /Water Tank/);
    await expect.poll(glow).toEqual(['tank']);
    await expect(pin('solar')).toHaveCSS('opacity', '0');
    expect(await clicks.count()).toBe(4);
    await pipe.click();
    await expect(ui.getByTestId('connection-back')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(inspector).toHaveAttribute('aria-label', /Water Tank/);
    await inspector.getByLabel('Close building inspector').click();
    // Keyboard and pen users on compact screens need the full name too.
    await page.setViewportSize({ width: 390, height: 844 });
    // The lab is outside the portrait camera at 25 m.
    const out = ui.getByRole('button', { name: 'Zoom out' });
    await out.click();
    await out.click();
    const lab = pin('lab');
    await expect(lab).toBeVisible();
    await pin('depot').focus();
    await page.keyboard.press('Tab');
    await expect(lab).toBeFocused();
    await expect(lab).toHaveCSS('opacity', '1');
    await expect.poll(glow).toEqual(['lab']);
    await expect(lab.locator('span')).toBeVisible();
    await expect
      .poll(() =>
        lab.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.left >= 0 &&
            r.right <= innerWidth &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          );
        })
      )
      .toBe(true);
    await expect(lab).toHaveAccessibleDescription(/Full power required.*reduce power demand/);
    await shot('keyboard');
    await page.keyboard.press('Enter');
    await expect(inspector).toHaveAttribute('aria-label', /Biological Research Center/);
    await inspector.getByLabel('Close building inspector').click();
  }
  await clicks.stop();
  await expect.poll(glow).toEqual([]);
  await expect(pump).toHaveCSS('opacity', '0');
  await shot('clear');

  await chooseWorldTool(page, 'Pipe', touch);
  await expect(active).toHaveCount(0);
  const pan = ui.getByRole('button', { name: 'Pan', exact: true });
  await pan.click();
  await pump.focus();
  await expect(pump).toHaveClass(/lit/);
  if (touch) await pump.tap();
  else await pump.click();
  await expect(pump).toHaveClass(/chosen/);
  await expect(active).toHaveCount(1);
  await expect(pan).toHaveAttribute('aria-pressed', 'true');
  await chooseWorldTool(page, 'Craft', touch);
  await expect(page.getByTestId('build-menu-overlay')).toBeVisible();
  await expect(ui.locator('[data-pin], [data-route], .leaders g')).toHaveCount(0);
  await page.getByTestId('world-build').click();
  await expect(pump).toHaveClass(/chosen/);
  await expect(pan).toHaveAttribute('aria-pressed', 'true');
  await ui.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(ui).toBeHidden();
  expect(await glow()).toEqual([]);
  expect(errors).toEqual([]);
});

test('customise drone layers without disturbing the view or the draft', async ({
  page,
  context,
  baseURL,
  hasTouch,
}, info) => {
  if (!baseURL) throw Error('Missing game URL');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 ** 2; i++) raw.writeUInt16LE(32768, 2 * i);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.addInitScript(() => {
    localStorage.setItem('playerGlobalPosition', JSON.stringify({ position: { x: 0.2, z: 0.4 } }));
  });
  await page.goto('/?quality=balanced');
  const hit = hasTouch ? 'tap' : 'click';
  await page.getByRole('button', { name: /^play/i }).first()[hit]();
  await expect(page.locator('#loading_overlay')).toBeHidden({ timeout: 45000 });
  await page.waitForFunction(() => window.terrainManager?.hasInitialized);
  // Prepared display fixture. The queue and quarry are deliberately unfunded.
  await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building'),
      p = stores.get('production');
    const player = stores.get('player').selfPlayerId;
    const foot = window.scene.getMeshByName('playerFoot_' + player)!.position;
    const site = (id: string, x: number, z: number, blueprintId = 'water_tank_01') => ({
      id,
      blueprintId,
      placedByPlayerId: player,
      position: {
        x: foot.x + x,
        z: foot.z + z,
        y: window.terrainManager!.sampleHeightAtEngine(foot.x + x, foot.z + z)?.y ?? foot.y,
      },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    });
    const coordinates = '/src/models/terrain/OreCoordinates.ts';
    const registration = '/src/models/terrain/GeologyRegistration.ts';
    const { engineToOre, activeOreFrame } = await import(coordinates);
    const { registerPoint } = await import(registration);
    const quarry = site('mine', -5, 4, 'excavator_01');
    const base = engineToOre(quarry.position);
    const frame = activeOreFrame();
    b.placedBuildings = [quarry];
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, ['mine']);
    await p.load();
    const future = site('site_future', 3, 3, 'storage_depot_01');
    const worldModule = '/src/models/terrain/WorldManager.ts';
    const world = (await import(worldModule)).default;
    const global = world.toGlobal(
      window.scene
        .activeCamera!.position.clone()
        .copyFromFloats(future.position.x, future.position.y, future.position.z)
    );
    const { x, y, z } = global;
    const paidMaterials = {
      ...b.availableBlueprints.find((bp: any) => bp.id === future.blueprintId).resourceCost,
    };
    const items = '/src/models/machines/FactoryBays.ts';
    const { ingredientId } = await import(items);
    const required = Object.fromEntries(
      Object.entries(paidMaterials).map(([name, n]) => [ingredientId(name), n])
    );
    const saved = await p.transact(({ production }: any) => {
      production.units.mine = {
        stock: {},
        progress: 0,
        batches: 0,
        quarryPlan: {
          version: 1,
          id: 'mine',
          base: { x: base.x, y: base.y, z: base.z },
          frame,
          surfaceY: base.y,
          yaw: 0,
          stageDepth: 6,
          registration: registerPoint('mine', base, frame, base.y),
          opening: [
            [-2, 1],
            [2, 1],
            [2, 5],
            [-2, 5],
          ].map(([x, z]) => ({ x: base.x + x, z: base.z + z })),
        },
      };
      production.worksites = {
        site_future: {
          building: { ...future, globalPosition: { x, y, z }, paidMaterials },
          required,
          delivered: {},
          rank: 1,
          fill: 0,
        },
      };
      return '';
    });
    if (!saved) throw Error('Could not save layer fixture: ' + p.message);
    b.placedBuildings = [
      quarry,
      ...Array.from({ length: 99 }, (_, i) =>
        site('extra-' + i, ((i % 10) - 4.5) * 8, (Math.floor(i / 10) - 4.5) * 8)
      ),
    ];
    b.enterWorldBuild();
  });
  const ui = page.getByTestId('world-build-view');
  await expect(ui).toHaveAttribute('data-camera', 'drone');
  const eye = ui.getByRole('button', { name: 'Map layers' });
  const pose = () =>
    page.evaluate(() => {
      const camera = window.scene.activeCamera!;
      return [
        ...camera.position.asArray(),
        ...camera.getForwardRay().direction.asArray(),
        camera.fov,
      ];
    });
  await chooseWorldTool(page, 'Pipe', hasTouch);
  await expect(ui.locator('.pin:not(.muted), .leaders g')).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const data = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production').data;
      return [data.units.mine?.quarryPlan?.id, data.worksites?.site_future?.rank];
    })
  ).toEqual(['mine', 1]);
  const before = await pose();
  if (!hasTouch) {
    await eye.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Map layers');
  }
  await eye[hit]();
  const dialog = page.getByRole('dialog', { name: 'Map layers' });
  const zone = ui.locator('[data-quarry-zone="mine"] polygon');
  const order = ui.locator('[data-drone-order="site_future"]');
  await expect(zone).toHaveCount(0);
  await expect(order).toHaveCount(0);
  const toggle = (name: string) => dialog.getByRole('switch', { name })[hit]();
  await toggle('Excavation zones');
  await expect(zone).toBeVisible();
  await toggle('Build orders');
  await expect(order).toHaveAttribute('data-order-rank', '1');
  await captureUi(page, info, 'map-layers.jpg', 94);
  await toggle('Excavation zones');
  await expect(zone).toHaveCount(0);
  await expect(order).toBeVisible();
  await toggle('Build orders');
  await expect(order).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(eye).toBeFocused();
  await expect(dialog).toBeHidden();
  expect(await pose()).toEqual(before);
  await eye[hit]();
  await ui.getByRole('button', { name: 'Zoom out' })[hit]();
  await expect(dialog).toBeHidden();
  expect(await pose()).not.toEqual(before);
});
