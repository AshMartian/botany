import { expect, test, type Page, type CDPSession } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

const debuggers = new WeakMap<
  Page,
  { session: CDPSession; scripts: Map<string, string>; profiling: boolean }
>();
async function bounded<T>(task: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      task,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Diagnostic timeout')), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
test.beforeEach(async ({ context, baseURL, page }) => {
  if (!baseURL) throw Error('Scanner story needs a configured game URL');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  page.on('console', (message) => {
    if (
      message.text().startsWith('SCANNER_HANG_LOG ') ||
      message.text().startsWith('MODEL_HANG_LOG ')
    )
      console.log(message.text());
  });
  const session = await context.newCDPSession(page),
    scripts = new Map<string, string>();
  session.on('Debugger.scriptParsed', (script) => scripts.set(script.scriptId, script.url));
  if (!process.env.LAZY_SCANNER_DEBUG) await session.send('Debugger.enable');
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 10000 });
  const profiling = !!process.env.GLOBAL_SCANNER_PROFILE;
  if (profiling) await session.send('Profiler.start');
  debuggers.set(page, { session, scripts, profiling });
});
async function enter(page: Page) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(() => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    w.shovelQA = {
      phases: [],
      actions: [],
      stores,
      inv: stores.get('inventory'),
      building: stores.get('building'),
      colony: stores.get('colony'),
      production: stores.get('production'),
    };
    const modelLog = (kind: string, extra: object = {}) =>
      console.log('MODEL_HANG_LOG ' + JSON.stringify({ kind, at: performance.now(), ...extra }));
    const modelRoots = new Set<string>();
    w.shovelQA.modelDraws = {};
    w.scene.onNewTransformNodeAddedObservable.add((node: any) => {
      if (node.name.startsWith('placed_')) modelLog('root-added', { name: node.name });
    });
    let frameStart = performance.now();
    w.scene.onBeforeRenderObservable.add(
      () => {
        frameStart = performance.now();
        for (const node of w.scene.transformNodes) {
          if (!node.name.startsWith('placed_') || modelRoots.has(node.name)) continue;
          const meshes = node.getChildMeshes();
          if (!meshes.length) continue;
          modelRoots.add(node.name);
          modelLog('meshes-ready', { name: node.name, count: meshes.length });
          let started = false,
            ended = false;
          for (const mesh of meshes) {
            const drawMesh = mesh.isAnInstance ? mesh.sourceMesh : mesh;
            drawMesh.onBeforeDrawObservable.addOnce(() => {
              if (!started) {
                started = true;
                modelLog('first-draw-start', { name: node.name, mesh: mesh.name });
              }
            });
            drawMesh.onAfterRenderObservable.addOnce(() => {
              if (!ended) {
                ended = true;
                w.shovelQA.modelDraws[node.name] = performance.now();
                modelLog('first-draw-done', { name: node.name, mesh: mesh.name });
              }
            });
          }
        }
      },
      -1,
      true
    );
    w.scene.onAfterRenderObservable.add(() => {
      const elapsed = performance.now() - frameStart;
      if (elapsed > 500) modelLog('slow-frame', { elapsed });
    });
    const watched = new Set([
      'withExclusiveAccess',
      'addItem',
      'equipItem',
      'craftRecipe',
      'confirmPlacement',
      'transact',
      'commitProductionDraft',
    ]);
    const record = (entry: object) => {
      console.log(
        'SCANNER_HANG_LOG ' +
          JSON.stringify({
            ...entry,
            pointerLocked: !!document.pointerLockElement,
            focus: document.activeElement?.tagName,
          })
      );
      w.shovelQA.actions.push({ ...entry, at: performance.now() });
      if (w.shovelQA.actions.length > 100) w.shovelQA.actions.shift();
    };
    for (const key of ['inventory', 'building', 'production'])
      stores.get(key).$onAction(({ name, after, onError }: any) => {
        if (!watched.has(name)) return;
        const id = key + ':' + name + ':' + performance.now();
        record({ id, status: 'start' });
        after(() => record({ id, status: 'done' }));
        onError((error: Error) => record({ id, status: 'error', error: error.message }));
      });
  });
}
async function phase<T>(page: Page, name: string, operation: () => Promise<T>): Promise<T> {
  const debuggerState = debuggers.get(page);
  if (name === 'Craft paid Wire' && debuggerState && !debuggerState.profiling) {
    await debuggerState.session.send('Profiler.start');
    debuggerState.profiling = true;
  }
  return test.step(
    name,
    async () => {
      await page.evaluate(
        (name) => (window as any).shovelQA.phases.push({ name, at: performance.now() }),
        name
      );
      return operation();
    },
    { timeout: 25000 }
  );
}
test.afterEach(async ({ page }, info) => {
  const state = debuggers.get(page);
  if (state && info.status !== info.expectedStatus) {
    const paused = new Promise<any>((resolve) => state.session.once('Debugger.paused', resolve));
    try {
      await bounded(state.session.send('Debugger.enable'), 1000);
      const [, snapshot] = await bounded(
        Promise.all([state.session.send('Debugger.pause'), paused]),
        5000
      );
      const frames = snapshot.callFrames.map((frame: any) => ({
        functionName: frame.functionName,
        location: frame.location,
        url: frame.url || state.scripts.get(frame.location.scriptId),
        scopes: frame.scopeChain,
      }));
      await info.attach('renderer-paused-stack', {
        body: JSON.stringify(frames, null, 2),
        contentType: 'application/json',
      });
      if (snapshot.callFrames[0]) {
        const source = await bounded(
          state.session.send('Debugger.getScriptSource', {
            scriptId: snapshot.callFrames[0].location.scriptId,
          }),
          5000
        );
        await info.attach('top-paused-script', {
          body: source.scriptSource,
          contentType: 'text/javascript',
        });
      }
    } catch (error) {
      await info.attach('renderer-pause-error', { body: String(error), contentType: 'text/plain' });
    } finally {
      await bounded(state.session.send('Debugger.resume'), 1000).catch(() => undefined);
    }
  }
  if (state?.profiling) {
    try {
      const profile = await bounded(state.session.send('Profiler.stop'), 5000);
      await info.attach('wire-phase-cpu-profile', {
        body: JSON.stringify(profile.profile),
        contentType: 'application/json',
      });
    } catch (error) {
      await info.attach('cpu-profile-error', { body: String(error), contentType: 'text/plain' });
    }
  }
  const diagnostics = await bounded(
    page.evaluate(() => {
      const w = window as any,
        q = w.shovelQA;
      return (
        q && {
          phases: q.phases,
          actions: q.actions,
          items: q.inv.items,
          hand: q.inv.loadout.hand,
          placement: {
            active: q.building.isPlacing,
            pending: q.building.isPlacementPending,
            error: q.building.placementError,
          },
          survey: q.stores.get('survey-tool')?.$state,
          aim: q.flagAim,
          pointerLocked: !!document.pointerLockElement,
        }
      );
    }),
    5000
  ).catch(() => null);
  await info.attach('scanner-story-diagnostics', {
    body: JSON.stringify(diagnostics, null, 2),
    contentType: 'application/json',
  });
});
async function aim(page: Page) {
  return page.evaluate(() => {
    const w = window as any,
      id =
        w.__GAME_DEBUG__.getState().playerId ??
        localStorage.getItem('terraform_together_player_id');
    const foot = w.scene.getMeshByName('playerFoot_' + id),
      root = w.scene.getMeshById('characterRoot_' + id);
    const hit = w.terrainManager.raycastTerrainFast(w.camera.babylonCamera.getForwardRay(40), 40);
    if (!foot || !hit) return null;
    const point = hit.point,
      reference = root?.position ?? foot.position;
    const horizontal = Math.hypot(point.x - foot.position.x, point.z - foot.position.z);
    const distance = Math.hypot(point.x - reference.x, point.z - reference.z),
      height = point.y - reference.y;
    return {
      horizontal,
      reachable:
        horizontal >= 0.6 &&
        horizontal <= 1.2 &&
        distance >= 0.42 &&
        distance <= 1.42 &&
        Math.hypot(distance - 0.36, height - 1.06) <=
          1.59 + (height < 0 ? Math.min(0.04, -height * 0.1) : 0),
    };
  });
}
async function aimShovel(page: Page) {
  for (let n = 0; n < 50; n++) {
    const point = await aim(page);
    if (point?.reachable) return;
    const dy = point && point.horizontal < 0.6 ? -4 : !point || point.horizontal > 2.5 ? 16 : 8;
    await page.mouse.move(140, 320);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(140, 320 + dy, { steps: 2 });
    await page.mouse.up({ button: 'right' });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
  }
  expect(
    await aim(page),
    'Actual native ray must reach the physical shovel envelope'
  ).toMatchObject({ reachable: true });
}
const regolith = (page: Page) =>
  page.evaluate(() => {
    const inv = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
    return inv.items
      .filter((i: any) => i.id === 'regolith')
      .reduce((sum: number, i: any) => sum + i.quantity, 0);
  });

test('shovel-first crafting, physical held excavation and paid scanner readouts', async ({
  page,
}, info) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await enter(page);
  const initial = await page.evaluate(async () => {
    const { inv, building, colony, stores } = (window as any).shovelQA;
    const count = (id: string) =>
      inv.items.filter((i: any) => i.id === id).reduce((n: number, i: any) => n + i.quantity, 0);
    const before = count('regolith');
    // Empty hands cannot bypass the first craft.
    await (window as any).__GAME_DEBUG__.collectRegolithAt(0, 1);
    const unchanged = before === count('regolith');
    // Only loose feedstock is seeded; all subsequent tools use the real paid craft.
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('iron', 2));
    building.enterBuildMode();
    building.activeTab = 'craft';
    building.searchQuery = 'Survey Shovel';
    building.activeCategory = 'all';
    return {
      unchanged,
      level: colony.level,
      first: stores.get('quests').next?.id,
      auger: building.canCraftRecipe('assemble_field_auger'),
    };
  });
  expect(initial).toMatchObject({
    unchanged: true,
    level: 1,
    first: 'starter-shovel',
    auger: { ok: false, reason: 'Requires colony level 3.' },
  });
  await expect(page.getByTestId('craft-button-craft_shovel')).toBeEnabled();
  await page.getByTestId('craft-button-craft_shovel').click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).shovelQA.inv.getItemById('shovel')?.quantity ?? 0)
    )
    .toBe(1);
  await page.keyboard.press('Escape');
  await page.evaluate(async () => {
    const w = window as any,
      { inv } = w.shovelQA;
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('shovel').stackId);
    w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = 0.65;
  });
  await aimShovel(page);
  await page.locator('#canvas').focus();
  await page.keyboard.down('KeyF');
  try {
    await expect.poll(() => regolith(page)).toBeGreaterThanOrEqual(2);
  } finally {
    await page.keyboard.up('KeyF');
  }
  // A shovel has physical reach. Turn to fresh ground rather than strike below its envelope.
  await page.evaluate(() => {
    const head = (window as any).scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
    const foot = (window as any).scene.getMeshByName(
      'playerFoot_' + (window as any).shovelQA.inv.currentPlayerId
    );
    foot.rotation.y += 0.9;
    head.rotation.x = 0.65;
  });
  await page.waitForTimeout(400);
  await aimShovel(page);
  await page.keyboard.down('KeyF');
  try {
    await expect.poll(() => regolith(page)).toBeGreaterThanOrEqual(3);
  } finally {
    await page.keyboard.up('KeyF');
  }
  await page.screenshot({ path: info.outputPath('starter-shovel.png') });
  const paid = await phase(page, 'Place Terr-B with collected Regolith', () =>
    page.evaluate(async () => {
      const w = window as any,
        { inv, building, stores } = w.shovelQA;
      const foot = w.scene.getMeshByName('playerFoot_' + inv.currentPlayerId);
      const position = foot.position.clone();
      position.x -= 8;
      position.y = w.terrainManager.sampleHeightAtEngine(position.x, position.z).y;
      const rotation = w.camera.babylonCamera.absoluteRotation.clone();
      rotation.set(0, 0, 0, 1);
      const before = building.getResourceCount('Regolith');
      building.selectBlueprintToBuild('replicator_01');
      building.setPlacementStatus(true);
      const placed = await building.confirmPlacement(position, rotation);
      return {
        debit: before - building.getResourceCount('Regolith'),
        placed,
        next: stores.get('quests').next?.id,
      };
    })
  );
  expect(paid).toMatchObject({ debit: 3, placed: true, next: 'power' });
  if (process.env.WAIT_FOR_TERRB_FIRST_RENDER) {
    await page.evaluate(() => {
      const w = window as any,
        q = w.shovelQA;
      const site = q.building.placedBuildings.find(
        (site: any) => site.blueprintId === 'replicator_01'
      );
      q.targetRoot = 'placed_' + site.id + '_root';
      q.station = site.position;
    });
    for (let i = 0; i < 12; i++) {
      await page.evaluate(() => {
        const w = window as any,
          q = w.shovelQA,
          cam = w.camera.babylonCamera;
        const foot = w.scene.getMeshByName('playerFoot_' + q.inv.currentPlayerId);
        const head = w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
        const target = foot.position.clone();
        target.copyFromFloats(q.station.x, q.station.y + 1, q.station.z);
        const delta = target.subtract(cam.globalPosition);
        foot.rotation.y = Math.atan2(delta.x, delta.z);
        head.rotation.x = -Math.atan2(delta.y, Math.hypot(delta.x, delta.z));
      });
      await page.waitForTimeout(100);
    }
    await phase(page, 'Commission Terr-B after its first actual draw', () =>
      page.waitForFunction(() => {
        const q = (window as any).shovelQA;
        return q.modelDraws[q.targetRoot] > 0;
      })
    );
  }
  await phase(page, 'Stage loose scanner feedstock', () =>
    page.evaluate(async () => {
      const { inv } = (window as any).shovelQA;
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('iron', 4));
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 2));
    })
  );
  const wire = await phase(page, 'Craft paid Wire', () =>
    page.evaluate(() => (window as any).shovelQA.building.craftRecipe('craft_wire'))
  );
  expect(wire.success, wire.message).toBe(true);
  if (process.env.SCANNER_WIRE_PROBE) return;
  const scanner = await phase(page, 'Craft paid Portable Scanner', () =>
    page.evaluate(() => (window as any).shovelQA.building.craftRecipe('craft_scanner'))
  );
  expect(scanner.success, scanner.message).toBe(true);
  const equipped = await phase(page, 'Equip the owned scanner', () =>
    page.evaluate(() => {
      const { inv } = (window as any).shovelQA;
      return inv.equipItem(inv.currentPlayerId, inv.getItemById('scanner').stackId);
    })
  );
  expect(equipped).toBe(true);
  await page.waitForTimeout(800);
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyF');
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).shovelQA.production.data.surveyEquipment?.history.length ?? 0
      )
    )
    .toBe(1);
  const survey = await page.evaluate(() => {
    const { inv, production } = (window as any).shovelQA;
    return {
      charge: production.data.surveyEquipment.devices[inv.getItemById('scanner').stackId].charge,
      deposits: Object.keys(production.data.ore.deposits).length,
      waters: Object.keys(production.data.surveyEquipment.waterSignals).length,
    };
  });
  expect(survey.charge).toBe(7);
  expect(survey.deposits).toBeGreaterThan(0);
  expect(survey.waters).toBeGreaterThan(0);
  const mobile = await page.evaluate(() => (window as any).shovelQA.stores.get('app').isMobile);
  if (mobile) {
    // Return from the keyboard/trackpad driver to actual touch controls before auditing portrait.
    await page.evaluate(() => document.exitPointerLock());
    await page.locator('.tool-title').tap();
    if ((await page.locator('.tool-title').getAttribute('aria-expanded')) === 'false')
      await page.locator('.tool-title').tap();
    await expect(page.getByRole('button', { name: 'Jump', exact: true })).toBeVisible();
  }
  const readout = page.getByTestId('resource-inspection');
  async function visibleAction() {
    const dock = await page.locator('.gameplay-action-dock').boundingBox();
    const actions = await page.locator('.crosshair-tooltip.docked').boundingBox();
    if (!dock || !actions) throw Error('Expected action dock and scanner action');
    expect(actions.y).toBeGreaterThanOrEqual(dock.y);
    expect(actions.y + actions.height).toBeLessThanOrEqual(dock.y + dock.height + 1);
  }
  await visibleAction();
  await expect(readout).toContainText('Subsurface water');
  await expect(readout).toContainText('L remaining');
  await page.screenshot({
    path: info.outputPath(mobile ? 'water-inspection-touch.png' : 'water-inspection-desktop.png'),
  });
  if (!mobile) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await visibleAction();
    await page.screenshot({ path: info.outputPath('scanner-dock-720.png') });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(readout).toBeVisible();
  const bounds = await readout.boundingBox();
  if (!bounds) throw Error('Expected visible resource readout');
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  if (mobile) {
    const dock = await page.locator('.gameplay-action-dock').boundingBox();
    const jump = await page.getByRole('button', { name: 'Jump', exact: true }).boundingBox();
    if (!dock || !jump) throw Error('Expected touch controls and action dock');
    expect(dock.y + dock.height).toBeLessThanOrEqual(jump.y - 4);
  }
  await visibleAction();
  await page.screenshot({ path: info.outputPath('water-inspection-portrait.png') });
  if (mobile) {
    await page.setViewportSize({ width: 844, height: 390 });
    await visibleAction();
    await page.screenshot({ path: info.outputPath('water-inspection-landscape.png') });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => {
    const w = window as any;
    const p = w.camera.babylonCamera.globalPosition;
    const roots = w.scene.transformNodes.filter(
      (n: any) => n.metadata?.oreBeacon && !n.isDisposed()
    );
    const forward = w.camera.babylonCamera.getForwardRay(1).direction;
    const score = (n: any) => {
      const d = n.position.subtract(p);
      return d.length() + 30 * (1 - d.normalize().dot(forward));
    };
    roots.sort((a: any, b: any) => score(a) - score(b));
    if (!roots.length) throw Error('Paid survey has no grounded flags');
    w.shovelQA.flag = roots[0];
  });
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      const w = window as any,
        { flag } = w.shovelQA,
        cam = w.camera.babylonCamera;
      const head = w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
      const fabric = flag.getChildMeshes().find((m: any) => m.name.endsWith('_survey_flag'));
      fabric.computeWorldMatrix(true);
      const point = fabric.getBoundingInfo().boundingBox.centerWorld.clone();
      const delta = point.subtract(cam.globalPosition);
      const foot = w.scene.getMeshByName('playerFoot_' + w.shovelQA.inv.currentPlayerId);
      foot.rotation.y = Math.atan2(delta.x, delta.z);
      head.rotation.x = -Math.atan2(delta.y, Math.hypot(delta.x, delta.z));
      const hit = w.scene.pickWithRay(
        cam.getForwardRay(48),
        (m: any) => m.isPickable && !m.name.startsWith('ghost_')
      );
      w.shovelQA.flagAim = {
        target: point.asArray(),
        camera: cam.globalPosition.asArray(),
        hit: hit?.pickedMesh?.name,
        point: hit?.pickedPoint?.asArray(),
        metadata: {
          oreBeacon: hit?.pickedMesh?.metadata?.oreBeacon,
          isTerrainChunk: hit?.pickedMesh?.metadata?.isTerrainChunk,
        },
        desired: [head.rotation.x, foot.rotation.y],
        actual: [cam.rotation.x, cam.rotation.y],
      };
    });
    await page.waitForTimeout(200);
    if ((await readout.allTextContents()).join(' ').includes('survey flag')) break;
  }
  await expect(readout).toContainText('survey flag');
  await expect(readout).toContainText('units remaining');
  await expect(readout).toContainText('m below survey surface');
  await page.screenshot({ path: info.outputPath('flag-inspection.png') });
  expect(errors).toEqual([]);
});
