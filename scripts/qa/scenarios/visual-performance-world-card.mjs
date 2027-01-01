import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  actualEntry,
  nativeReady,
  requireContinuation,
  settlePlayerSave,
} from './conveyor-common.mjs';

export async function recordWorldCardIdentity(qa, options, label) {
  if (options.url) return actualEntry(qa, label);
  const provenancePath = path.join(qa.out, 'provenance.json'),
    bytes = await fs.readFile(provenancePath),
    provenance = JSON.parse(bytes),
    moduleScripts = await qa.page
      .locator('script[type="module"][src]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('src')));
  qa.log(label, {
    mode: 'private-vite-source',
    compiledAppIdentity: false,
    documentUrl: qa.page.url(),
    moduleScripts,
    sourceRevision: provenance.revision,
    sourceRoot: provenance.root,
    sourceHashCount: Object.keys(provenance.sourceHashes).length,
    provenancePath,
    provenanceSha256: createHash('sha256').update(bytes).digest('hex'),
    sourceHashesSha256: createHash('sha256')
      .update(JSON.stringify(provenance.sourceHashes))
      .digest('hex'),
    actualViewport: qa.page.viewportSize(),
  });
}

async function nativeZoom(qa, origin) {
  const { page } = qa;
  if (!qa.touch) {
    const clear = await page.evaluate(() => {
      for (const [fx, fy] of [
        [0.5, 0.55],
        [0.35, 0.45],
        [0.65, 0.5],
        [0.2, 0.65],
      ]) {
        const x = innerWidth * fx,
          y = innerHeight * fy;
        if (document.elementFromPoint(x, y)?.id === 'canvas') return { x, y };
      }
      return null;
    });
    qa.check('normal-wheel-origin-clear', !!clear, { clear, formerLookOrigin: origin });
    await page.mouse.move(clear.x, clear.y);
    await page.mouse.wheel(0, -80);
    return;
  }
  const point = await page.evaluate(() => {
    for (const [fx, fy] of [
      [0.5, 0.55],
      [0.35, 0.45],
      [0.65, 0.5],
    ]) {
      const x = innerWidth * fx,
        y = innerHeight * fy;
      if (
        [-42, -22, 22, 42].every((dx) =>
          document.elementFromPoint(x + dx, y)?.closest('#controller_look')
        )
      )
        return { x, y };
    }
    return null;
  });
  qa.check('normal-pinch-origin-clear', !!point, point);
  const session = await page.context().newCDPSession(page);
  const points = (d) => [
    { x: point.x - d, y: point.y, id: 7 },
    { x: point.x + d, y: point.y, id: 8 },
  ];
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(22) });
    for (const distance of [28, 35, 42]) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: points(distance),
      });
      await page.waitForTimeout(70);
    }
  } finally {
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
  }
}

// Acquisition is observed after releasing input; geometry acceptance below stays exact.
export async function observeStableInstrument(observe, {
  expectedTarget,
  now = () => performance.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const start = now(), samples = [];
  let consecutive = [];
  const policy = { positionMetres: 0.0001, rotationRadians: 0.00001, matrix: 0.00001, footMetres: 0.001, samples: 3, spanMs: 250, timeoutMs: 2000 };
  const close = (a,b,eps) => a.length === b.length && a.every((v,i) => Number.isFinite(v) && Number.isFinite(b[i]) && Math.abs(v-b[i]) <= eps);
  const same = (a,b) => a.target === b.target && a.indicator === b.indicator && a.near === b.near && a.connection === b.connection &&
    close(Object.values(a.cameraPosition), Object.values(b.cameraPosition), policy.positionMetres) &&
    close(Object.values(a.cameraRotation), Object.values(b.cameraRotation), policy.rotationRadians) &&
    close(a.cameraMatrix,b.cameraMatrix,policy.matrix) &&
    Math.hypot(a.foot.x-b.foot.x,a.foot.y-b.foot.y,a.foot.z-b.foot.z) <= policy.footMetres;
  const finish = (stable,timedOut) => ({ stable,timedOut,hit: stable && consecutive.every((s) => s.actualInstrument && s.idle), samples, stableSamples: stable ? consecutive : [], policy,elapsedMs:now()-start });
  while(now()-start < policy.timeoutMs) {
    let timer;
    const expired=Symbol('deadline');
    let seen;
    try {
      seen=await Promise.race([observe(),new Promise((resolve)=>{timer=setTimeout(()=>resolve(expired),policy.timeoutMs-(now()-start));})]);
    } finally { clearTimeout(timer); }
    if(seen===expired || now()-start>=policy.timeoutMs) break;
    const forward=seen.move?.forward;
    const idle=!!forward && !['front','back','left','right','isMoving'].some((key) => forward[key]) && seen.move.speed===0 && seen.move.rollSpeed===0;
    const sample={atMs:now()-start,actualInstrument:seen.target===expectedTarget&&seen.near&&seen.indicator&&!seen.connection,idle,seen};
    samples.push(sample);
    if(consecutive.length && consecutive[0].idle === idle && same(consecutive[0].seen,seen)) consecutive.push(sample); else consecutive=[sample];
    if(consecutive.length>3) consecutive.shift();
    if(consecutive.length===3 && sample.atMs-consecutive[0].atMs>=250) return finish(true,false);
    await sleep(Math.min(125,Math.max(0,policy.timeoutMs-(now()-start))));
  }
  return finish(false,true);
}

// A carried-over real hit may already be settled; never perturb it just to test it.
export async function observeCarriedInstrument(observe, options = {}) {
  const initial = await observe();
  if (initial.target !== options.expectedTarget || !initial.near || !initial.indicator || initial.connection)
    return { attempted: false, initial, hit: false };
  return { attempted: true, initial, ...(await observeStableInstrument(observe, options)) };
}

export async function reachInstrument(qa, targetId, optionsForReach = {}) {
  const page = qa.page;
  const trace = [];
  const observe = () =>
    page.evaluate(async (id) => {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const store = window.__colonyStores(),
        glance = store.get('machineGlance'),
        s = window.scene,
        c = s.activeCamera;
      const meshes = s.meshes
        .filter(
          (m) =>
            m.metadata?.station?.buildingId === id &&
            m.isVisible &&
            m.isEnabled() &&
            m.getTotalVertices() > 0
        )
        .sort(
          (a, b) =>
            a.getBoundingInfo().boundingBox.centerWorld.y -
              b.getBoundingInfo().boundingBox.centerWorld.y ||
            b.getTotalVertices() - a.getTotalVertices()
        );
      if (!meshes.length) throw Error('No rendered worker mesh');
      const t = meshes[0].getBoundingInfo().boundingBox.centerWorld,
        ray = c.getForwardRay(),
        p = ray.origin,
        f = ray.direction;
      const dx = t.x - p.x,
        dy = t.y - p.y,
        dz = t.z - p.z;
      const rawHit = s.pickWithRay(ray);
      const picked = rawHit?.pickedMesh;
      const players = store.get('player');
      const self = players.selfPlayer ?? players.getPlayer(players.selfPlayerId);
      let yaw = Math.atan2(dx, dz) - Math.atan2(f.x, f.z);
      yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      return {
        rawScenePick: picked ? { name: picked.name, id: picked.id, distance: rawHit.distance,
          buildingId: picked.metadata?.buildingId, stationBuildingId: picked.metadata?.station?.buildingId,
          siteLineId: picked.metadata?.siteLineId, terrain: !!(picked.metadata?.isTerrainChunk || picked.metadata?.volumetricTerrain) } : null,
        pickScope: 'Default scene ray pick diagnostic; actual target/indicator come from game crosshair store, which has additional filters.',
        cameraMatrix: [...c.getTransformationMatrix().m],
        move: JSON.parse(JSON.stringify(self.move)),
        target: glance.target,
        near: glance.near,
        indicator: glance.indicator,
        connection: !!glance.connection,
        reading: glance.card?.reading,
        aimDistance: Math.hypot(dx, dy, dz),
        yaw,
        pitch: Math.asin(dy / Math.hypot(dx, dy, dz)) - Math.asin(f.y),
        average: window.average || 1,
        foot: window.__GAME_DEBUG__.getState().playerPosition,
        mesh: meshes[0].name,
        stationTargetPolicy: 'lowest actual visible station assembly centre, not the upper cap',
        point: { x: t.x, y: t.y, z: t.z },
        headPitch: s.getMeshById('playerHead_' + store.get('player').selfPlayerId)?.rotation.x,
        cameraRotation: { x: c.rotation.x, y: c.rotation.y },
        cameraPosition: { x: c.position.x, y: c.position.y, z: c.position.z },
      };
    }, targetId);
  let reached = false,
    previousFoot,
    stalled = 0,
    zooms = 0;
  for (let approach = 0; approach < 18 && !reached; approach++) {
    const carried = await observeCarriedInstrument(observe, { expectedTarget: targetId });
    qa.log('carried-over-instrument-acquisition', { approach, ...carried });
    if (carried.hit) { reached = true; break; }
    const start = await page.evaluate((touch) => {
      for (const [fx, fy] of [
        [0.52, 0.48],
        [0.65, 0.4],
        [0.4, 0.4],
        [0.75, 0.6],
      ]) {
        const x = innerWidth * fx,
          y = innerHeight * fy,
          el = document.elementFromPoint(x, y);
        if (touch ? !!el?.closest('#controller_look') : el?.id === 'canvas') return { x, y };
      }
      return null;
    }, qa.touch);
    qa.check('clear-native-look-origin-' + approach, !!start, start);
    const session = qa.touch ? await page.context().newCDPSession(page) : null;
    let x = start.x,
      y = start.y;
    const move = async (dx, dy) => {
      x += dx;
      y += dy;
      if (session)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y, id: 3 }],
        });
      else await page.mouse.move(x, y);
    };
    if (session)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, id: 3 }],
      });
    else {
      await page.mouse.move(x, y);
      await page.mouse.down({ button: 'right' });
    }
    try {
      // Activate one real drag first; later fine corrections stay in the same gesture.
      await move(qa.touch ? 12 : 6, 0);
      await page.waitForTimeout(180);
      for (let n = 0; n < 18; n++) {
        const seen = await observe();
        trace.push({ approach, n, ...seen });
        qa.log('native-look-observation', { approach, n, ...seen });
        if (seen.target === targetId && seen.indicator) {
          reached = seen.near;
          break;
        }
        if (seen.aimDistance > 8 && Math.abs(seen.yaw) < 0.008 && Math.abs(seen.pitch) < 0.008)
          break;
        const dx = Math.max(-100, Math.min(100, (seen.yaw / (0.004 * seen.average)) * 0.7)),
          dy = Math.max(-70, Math.min(70, (-seen.pitch / (0.004 * seen.average)) * 0.7));
        if (
          x + dx < 10 ||
          x + dx > page.viewportSize().width - 10 ||
          y + dy < 10 ||
          y + dy > page.viewportSize().height - 10
        )
          break;
        await move(dx, dy);
        await page.waitForTimeout(180);
      }
    } finally {
      if (session) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await session.detach();
      } else await page.mouse.up({ button: 'right' });
    }
    if (reached) {
      const acquisition = await observeStableInstrument(observe, { expectedTarget: targetId });
      qa.log('post-release-instrument-acquisition', { approach, ...acquisition });
      reached = acquisition.hit;
      if (reached) break;
      // Input is released. A transient old hit never qualifies the next UI action.
      // Continue existing native aim budget without walking from a stale near hit.
      continue;
    }
    const last = await observe();
    if (
      optionsForReach?.['native-zoom'] === 'true' &&
      zooms < 3 &&
      last.near &&
      last.target === targetId &&
      !last.indicator &&
      last.pitch > 0.06 &&
      last.headPitch < -0.7
    ) {
      await nativeZoom(qa, start);
      zooms++;
      await page.waitForTimeout(400);
      qa.log('world-card-normal-zoom', { zooms, before: last, after: await observe() });
      continue;
    }
    if (
      !(last.target === targetId && last.indicator) &&
      (Math.abs(last.yaw) > 0.03 || Math.abs(last.pitch) > 0.03)
    )
      continue;
    const displacement = previousFoot
      ? Math.hypot(last.foot.x - previousFoot.x, last.foot.z - previousFoot.z)
      : Infinity;
    stalled = displacement < 0.08 ? stalled + 1 : 0;
    previousFoot = last.foot;
    const sideways = stalled >= 2 ? (approach % 4 < 2 ? -1 : 1) : 0;
    qa.log('normal-aligned-approach', { approach, sideways, displacement, observed: last });
    if (qa.touch) {
      const box = await page.locator('#controller_box_move').boundingBox(),
        x = box.x + box.width / 2,
        y = box.y + box.height / 2,
        moveSession = await page.context().newCDPSession(page);
      try {
        await moveSession.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y, id: 4 }],
        });
        await moveSession.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + 45 * sideways, y: y - (sideways ? 0 : 45), id: 4 }],
        });
        await page.waitForTimeout(550);
        await moveSession.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });
      } finally {
        await moveSession.detach();
      }
    } else await qa.holdKey(sideways < 0 ? 'KeyA' : sideways > 0 ? 'KeyD' : 'KeyW', 550);
    await page.waitForTimeout(200);
  }

  const final = await observe();
  qa.check(
    'actual-machine-instrument-within-native-budget',
    reached && final.target === targetId && final.near && final.indicator && !final.connection,
    { trace, final }
  );
  return final;
}
export function worldCardProfiles(touch, options = {}) {
  if (!touch) return [{ width: 1280, height: 820 }];
  return [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
    ...(options.compact === 'true' ? [{ width: 320, height: 568 }] : []),
  ];
}
export function worldCardCustody(s) {
  return {
    inventory: s.inventory,
    production: s.production,
    anchors: s.sites
      .map(
        ({
          id,
          blueprintId,
          globalPosition,
          rotation,
          foundation,
          foundationId,
          foundationPlan,
          surfaceFrameVersion,
          anchorVersion,
        }) => ({
          id,
          blueprintId,
          globalPosition,
          rotation,
          foundation,
          foundationId,
          foundationPlan,
          surfaceFrameVersion,
          anchorVersion,
        })
      )
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}
export function worldCardClear(result, expectedTarget) {
  return (
    result.target === expectedTarget &&
    result.near &&
    result.indicator &&
    !result.connection &&
    result.inside &&
    result.outsideDock &&
    result.overflowX <= 1 &&
    result.statsCount > 0 &&
    result.obstacles.every((o) => !o.overlap)
  );
}
function sameGeometry(a, b) {
  const select = ({
    x,
    y,
    w,
    h,
    inside,
    outsideDock,
    statsCount,
    overflowX,
    obstacles,
    target,
    near,
    indicator,
    connection,
  }) => ({
    x,
    y,
    w,
    h,
    inside,
    outsideDock,
    statsCount,
    overflowX,
    obstacles,
    target,
    near,
    indicator,
    connection,
  });
  const equal = (x, y) => {
    if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) <= 0.1;
    if (x === null || y === null || typeof x !== 'object' || typeof y !== 'object') return x === y;
    const keys = Object.keys(x);
    return keys.length === Object.keys(y).length && keys.every((k) => k in y && equal(x[k], y[k]));
  };
  return equal(select(a), select(b));
}
export async function observeStableGeometry(
  observe,
  {
    expectedTarget,
    now = () => performance.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  const start = now(),
    samples = [];
  let consecutive = [];
  const result = (stable, timedOut) => ({
    stable,
    timedOut,
    clear: stable && consecutive.every((s) => s.clear),
    samples,
    stableSamples: stable ? consecutive : [],
    elapsedMs: now() - start,
    firstBadSampleMs: samples.find((s) => !s.clear)?.atMs ?? null,
    firstClearSampleMs: samples.find((s) => s.clear)?.atMs ?? null,
    timingScope: 'observed sample times, not proven paint latency',
  });
  while (now() - start < 2000) {
    let timer;
    const remaining = Math.max(0, 2000 - (now() - start)),
      expired = Symbol('deadline');
    let geometry;
    try {
      geometry = await Promise.race([
        observe(),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(expired), remaining);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (geometry === expired || now() - start >= 2000) break;
    const sample = {
      atMs: now() - start,
      clear: worldCardClear(geometry, expectedTarget),
      geometry,
    };
    samples.push(sample);
    if (!consecutive.length || sameGeometry(consecutive[0].geometry, geometry))
      consecutive.push(sample);
    else consecutive = [sample];
    if (consecutive.length > 3) consecutive.shift();
    if (consecutive.length === 3 && sample.atMs - consecutive[0].atMs >= 250)
      return result(true, false);
    await sleep(Math.min(125, Math.max(0, 2000 - (now() - start))));
  }
  return result(false, true);
}

async function cardBounds(qa, label) {
  const observation = await observeStableGeometry(
    () =>
      qa.page.getByTestId('machine-glance').evaluate(async (el) => {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const glance = window.__colonyStores().get('machineGlance');
        const r = el.getBoundingClientRect(),
          stats = el.querySelector('.stats'),
          obstacles = [...document.querySelectorAll('.gameplay-action-dock,.tool-overlay')]
            .filter((node) => {
              const b = node.getBoundingClientRect(),
                s = getComputedStyle(node);
              return b.width && b.height && s.visibility !== 'hidden' && s.display !== 'none';
            })
            .map((node) => {
              const b = node.getBoundingClientRect();
              return {
                className: node.className,
                x: b.x,
                y: b.y,
                w: b.width,
                h: b.height,
                overlap:
                  r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom,
              };
            });
        return {
          renderAt: performance.now(),
          target: glance.target,
          near: glance.near,
          indicator: glance.indicator,
          connection: !!glance.connection,
          text: el.innerText,
          stats: stats?.innerText,
          statsCount: stats?.children.length || 0,
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
          inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          outsideDock: !el.closest('.gameplay-action-dock,.tool-overlay'),
          obstacles,
          overflowX: el.scrollWidth - el.clientWidth,
        };
      }),
    { expectedTarget: qa.aliases.miner }
  );
  qa.log('machine-card-geometry-observations', { label, ...observation });
  qa.check(label, observation.stable && observation.clear && !observation.timedOut, observation);
}
async function inspectorRoundTrip(qa, targetId) {
  const { page, activate: a } = qa,
    ui = await qa.world();
  await a(ui.getByRole('button', { name: 'Manage', exact: true }));
  await a(ui.getByTestId('world-flow'));
  const picker = page.getByRole('combobox', { name: 'Find machine or route', exact: true });
  await a(picker);
  await a(
    page
      .locator('#' + (await picker.getAttribute('aria-controls')))
      .locator('[role=option][data-value=' + JSON.stringify(targetId) + ']')
  );
  await a(page.getByRole('button', { name: 'Manage station', exact: true }));
  const panel = page.getByTestId('building-inspector');
  await panel.waitFor();
  const bounds = await panel.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      overflow: el.scrollWidth - el.clientWidth,
    };
  });
  const active = await page.evaluate(
    () => window.__colonyStores().get('building-inspector').activeId
  );
  qa.check(
    'same-worker-inspector-whole',
    active === targetId && bounds.inside && bounds.overflow <= 1,
    { active, targetId, bounds }
  );
  await qa.checkpoint('same-worker-inspector');
  await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
  await qa.walk();
}
export default function scenario(options = {}) {
  requireContinuation(options);
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 240000,
    hypothesis:
      'Native walking and look can reach retained Terr-C and reveal its rich machine card clear of expanded auger/HUD in each declared viewport, preserving resources/orders/anchors and a settled-pose reload.',
    async run(qa) {
      await nativeReady(qa);
      await recordWorldCardIdentity(qa, options, 'world-card-entry-before');
      const initial = await qa.state(),
        targetId = qa.aliases.miner;
      qa.check(
        'retained-terr-c-present',
        !!targetId && initial.sites.some((s) => s.id === targetId),
        { targetId }
      );
      qa.note(
        'Exact retained prepared colony, no new setup assistance. Max18 native approaches per viewport/240s overall. Blocked LOS fails without line-card substitution. Walking may change pose; resources/orders stay unchanged. No production, performance or physical-device claim.'
      );
      await qa.walk();
      const { page, activate: a } = qa;
      const auger = await page.evaluate(() => {
        const item = window.__colonyStores().get('inventory').getItemById('auger');
        return item && { type: item.position.type, index: item.position.index };
      });
      qa.check('retained-auger-hotbar', auger?.type === 'hotbar', auger);
      await a(
        page.locator(
          '.hotbar-slot[data-inventory-index=' + JSON.stringify(String(auger.index)) + ']'
        )
      );
      for (const viewport of worldCardProfiles(qa.touch, options)) {
        await page.setViewportSize(viewport);
        qa.log('world-card-viewport', viewport);
        const title = page.locator('.tool-title');
        if ((await title.getAttribute('aria-expanded')) === 'false') await a(title);
        const reached = await reachInstrument(qa, targetId, options);
        qa.check(
          'actual-machine-not-line-' + viewport.width,
          reached.target === targetId && reached.indicator && reached.near && !reached.connection,
          reached
        );
        const reading = page.getByTestId('machine-glance'),
          show = reading.getByRole('button', { name: 'Show details', exact: true });
        if (await show.isVisible()) await a(show);
        await cardBounds(qa, 'rich-machine-card-clear-of-auger-' + viewport.width);
        await qa.checkpoint('rich-machine-card-auger-' + viewport.width);
        const hide = reading.getByRole('button', { name: 'Hide details', exact: true });
        if (qa.touch) await a(hide);
        else {
          await hide.focus();
          await page.keyboard.press('Escape');
        }
        qa.check(
          'native-details-dismissed-' + viewport.width,
          !(await reading.locator('.stats').isVisible()),
          {}
        );
        await a(show);
        await cardBounds(qa, 'rich-machine-card-reopened-' + viewport.width);
        await qa.checkpoint('machine-card-reopened-' + viewport.width);
      }
      await inspectorRoundTrip(qa, targetId);
      await settlePlayerSave(qa);
      const final = await qa.state();
      qa.check(
        'walking-ui-preserves-materials-orders-and-anchors',
        JSON.stringify(worldCardCustody(initial)) === JSON.stringify(worldCardCustody(final)),
        {}
      );
      await qa.checkpoint('world-card-settled-final');
    },
    async afterReload(qa, before) {
      await nativeReady(qa);
      await recordWorldCardIdentity(qa, options, 'world-card-entry-after-reload');
      const after = await qa.state();
      qa.check(
        'world-card-full-custody-reloads',
        JSON.stringify(worldCardCustody(before)) === JSON.stringify(worldCardCustody(after)),
        {}
      );
      qa.check(
        'world-card-settled-walking-pose-reloads',
        Math.hypot(
          before.geographicPlayer.x - after.geographicPlayer.x,
          before.geographicPlayer.z - after.geographicPlayer.z
        ) < 0.001,
        { before: before.geographicPlayer, after: after.geographicPlayer }
      );
      await qa.checkpoint('world-card-reload-verified');
    },
  };
}
