import { chooseOption } from './ui-select.mjs';
import { gameplayActions } from './ui-actions.mjs';
import {
  stablePolarJSON,
  qualifyPolarBaseline,
  polarCustodySnapshot,
  comparePolarCustody,
  polarRegionalCustody,
  comparePolarRegionalCustody,
  comparePolarFiniteBudgets,
  comparePolarIrrigation,
  compareInactiveSiteAnchors,
} from './polar-ore-contracts.mjs';
import {
  chooseAtlasDestination,
  trustedAtlasTransfer,
  waitPolarNativeTerrain,
} from './polar-ore-ui.mjs';
import {
  startRoverMotionObservation,
  stopRoverMotionObservation,
  scoreRoverMotion,
} from './rover-motion-observer.mjs';
import { readRenderedContacts, summarizeRenderedContacts } from './rendered-contacts.mjs';
import { readPolarRouteDiagnostic } from './polar-route-diagnostic.mjs';
import { egressKnownStorageRoof } from './polar-arrival-egress.mjs';

/** Frozen custody must contain the final parked authority pose, not a braking trace. */
export function isPolarRoverParked(snapshot, roverId) {
  const motion = snapshot.production?.units?.[roverId]?.motion;
  const speed = motion?.speed ?? 0,
    angularVelocity = motion?.angularVelocity ?? 0;
  return (
    !!motion &&
    snapshot.colony?.disabled?.[roverId] === true &&
    !snapshot.productionBusy &&
    Number.isFinite(speed) &&
    Number.isFinite(angularVelocity) &&
    speed === 0 &&
    angularVelocity === 0 &&
    !motion.stepTrace
  );
}
/** A retry spends only the additional reserve needed to restore haulable paid stock. */
export function polarOreExtractionPlan(passedExtraction, stock, remaining) {
  const stockTarget = passedExtraction ? 4 : 6;
  const productionNeeded = Math.max(passedExtraction ? 0 : 4, stockTarget - stock);
  if (productionNeeded > remaining)
    throw Error('Insufficient finite reserve for paid continuation.');
  return { stockTarget, productionNeeded, reuseEvidence: passedExtraction };
}

/** Choose a native metric standing point clear of the rover, buildings and its route. */
export function rankPolarOperatorPositions({
  foot,
  rover,
  route = [],
  obstacles = [],
  candidates = [],
}) {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const segmentDistance = (p, a, b) => {
    const dx = b.x - a.x,
      dz = b.z - a.z,
      length = dx * dx + dz * dz;
    const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / length)) : 0;
    return distance(p, { x: a.x + t * dx, z: a.z + t * dz });
  };
  return candidates
    .filter(
      (p) =>
        Number.isFinite(p.y) &&
        distance(p, rover) >= 5.8 &&
        obstacles.every((o) => distance(p, o) > o.radius + 0.9)
    )
    .map((p) => {
      const routeGap =
        route.length > 1
          ? Math.min(...route.slice(1).map((b, i) => segmentDistance(p, route[i], b)))
          : Infinity;
      return {
        ...p,
        routeGap,
        score:
          distance(p, foot) + (routeGap < 3.2 ? 100 : 0) + Math.max(0, 7 - distance(p, rover)) * 2,
      };
    })
    .sort((a, b) => a.score - b.score);
}
export function choosePolarOperatorPosition(context) {
  return rankPolarOperatorPositions(context)[0] ?? null;
}
/** Bounded read-only route trials happen before any ordinary walking input. */
export async function findReachablePolarOperatorPosition(ranked, plan, maxCandidates = 24) {
  const trials = [];
  for (const point of ranked.slice(0, maxCandidates)) {
    const route = await plan(point);
    trials.push({ point, status: route.status, reason: route.reason });
    if (route.status === 'ready') return { point, trials };
  }
  return { point: null, trials };
}
/** Read-only framing target: camera-right offset keeps the rover left of pilot/prompt. */
export function polarRoverAimTarget({ rover, camera, offsetM = 2.5 }) {
  if (
    ![rover?.x, rover?.y, rover?.z, camera?.x, camera?.z, offsetM].every(Number.isFinite) ||
    offsetM < 0
  )
    throw Error('Finite camera and rover coordinates are required for framing.');
  const dx = rover.x - camera.x,
    dz = rover.z - camera.z,
    length = Math.hypot(dx, dz);
  const right =
    length > 1e-6
      ? { x: dz / length, z: -dx / length }
      : {
          x: Math.cos(Number.isFinite(camera.yaw) ? camera.yaw : 0),
          z: -Math.sin(Number.isFinite(camera.yaw) ? camera.yaw : 0),
        };
  const offset = { x: right.x * offsetM, z: right.z * offsetM };
  return {
    point: { x: rover.x + offset.x, y: rover.y, z: rover.z + offset.z },
    offset,
    offsetM,
    direction: 'camera-right',
    basis: length > 1e-6 ? 'camera-to-rover-horizontal' : 'camera-yaw-fallback',
  };
}

/** Fixed before recording; neither successful delivery nor scoring shortens this clip. */
export function polarMotionClipDeadline(startedMs) {
  return startedMs + 18000;
}

/** Initial economy receipts may be reused; resumed motion needs its own measured clip. */
export function canReusePolarDeliveryWindow(
  window,
  { frame, suffix, runtimeSourceSha256, stagePassed }
) {
  return (
    stagePassed &&
    window.frame === frame &&
    window.window === suffix &&
    window.deliveryCompleted &&
    window.runtimeSourceSha256 === runtimeSourceSha256 &&
    window.score.assessed.failed === 0 &&
    (suffix === 'initial' || window.score.status === 'assessed-gates-pass')
  );
}
/** Paid two-pole continuation. Runtime module access is observational only.
 * All travel, collection, crafting, construction, configuration and switches use UI. */
export async function runPolarOre(api) {
  const {
    page,
    state,
    waitState,
    capture,
    build,
    inspect,
    closeMachine,
    report,
    priorReport,
    log,
  } = api;
  const previous = priorReport?.polarOre;
  const qualification = priorReport?.polarQualification;
  if (!qualification?.completed) throw Error('A completed paid polar qualification is required.');
  const initial = await state();
  if (!previous) {
    const qualified = qualifyPolarBaseline(initial, qualification);
    if (!qualified.pass) throw Error('Paid baseline rejected: ' + JSON.stringify(qualified));
  }
  report.polarQualification = structuredClone(qualification);
  report.polarOre = {
    ...structuredClone(previous ?? {}),
    version: 1,
    completed: false,
    checks: (previous?.checks ?? [])
      .filter((c) => c.result === 'pass')
      .map((c) => ({ ...c, inheritedFrom: priorReport.label })),
    regions: structuredClone(previous?.regions ?? {}),
    travel: [...(previous?.travel ?? [])],
    motion: (previous?.motion ?? []).map((w) => ({
      ...w,
      inheritedFrom: w.inheritedFrom ?? priorReport.label,
    })),
    contacts: (previous?.contacts ?? []).map((c) => ({
      ...c,
      inheritedFrom: c.inheritedFrom ?? priorReport.label,
    })),
    events: [],
    authorityBoundary: {
      sourceSave: report.continuedFrom,
      sourceLabel: priorReport.label,
      qualification: qualification.inputSaveSha256,
      inputMode: 'ordinary keyboard, pointer and UI',
      clockMode: 'real time',
      grants: 0,
      costBypasses: 0,
      scope:
        'Paid North and South cap ore extraction, physical hauling, atlas travel and reload; archived raster authority retained.',
    },
  };
  const audit = report.polarOre;
  const has = (id) => audit.checks.some((c) => c.id === id && c.result === 'pass');
  const event = (name, details = {}) => {
    audit.events.push({ name, at: new Date().toISOString(), ...details });
    log(name, details);
  };
  const check = (id, pass, observed) => {
    audit.checks.push({ id, result: pass ? 'pass' : 'fail', observed });
    if (!pass) throw Error(id + ': ' + JSON.stringify(observed));
  };
  const checkpoint = (name) => capture('polar-ore-' + name);
  const { toggle, transfer, craft } = gameplayActions({ ...api, event });
  const unit = (s, id) => s.production.units[id];
  const delivered = (s, item) => s.production.ore?.delivered?.[item] ?? 0;
  const close = async () => {
    if (await page.getByTestId('machine-menu-overlay').isVisible()) await closeMachine();
  };
  async function waitReal(name, predicate, timeout = 240000, onSample) {
    const start = Date.now();
    let nextLog = start + 20000;
    while (Date.now() - start < timeout) {
      const s = await state();
      if (onSample) await onSample(s);
      if (predicate(s)) return s;
      if (Date.now() > nextLog) {
        event(name + '-waiting', {
          seconds: Math.round((Date.now() - start) / 1000),
          chart: s.spatial.chart,
          grid: s.grid,
          shortage: s.colony.shortage,
          units: Object.fromEntries(
            Object.values(audit.regions)
              .flatMap((r) => [r.miner, r.rover])
              .filter(Boolean)
              .map((id) => [
                id,
                {
                  status: unit(s, id)?.status,
                  cargo: unit(s, id)?.cargo,
                  energyWh: unit(s, id)?.energyWh,
                },
              ])
          ),
        });
        await checkpoint(name + '-progress');
        nextLog = Date.now() + 20000;
      }
      await page.waitForTimeout(500);
    }
    throw Error(name + ' timed out in real time: ' + JSON.stringify(await state()));
  }
  async function pauseCollectors() {
    for (const site of (await state()).sites)
      if (
        ['excavator_01', 'polar_harvester_01'].includes(site.blueprintId) &&
        !(await state()).colony.disabled[site.id]
      )
        await toggle(site.id, false);
  }
  async function harvestIce(frame) {
    if (has(frame + '-surface-ice')) return;
    const before = await state();
    const options = await page.evaluate(async () => {
      const { polarSurfaceAt } = await import('/src/models/terrain/PolarBiome.ts');
      const W = (await import('/src/models/terrain/WorldManager.ts')).default;
      const inv = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
      const f = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_')).position;
      const points = [];
      for (let n = 0; n < 16; n++) {
        const a = (n * Math.PI) / 8,
          p = { x: f.x + 2.6 * Math.cos(a), y: f.y, z: f.z + 2.6 * Math.sin(a) };
        const ground = window.terrainManager?.sampleHeightAtEngine(p.x, p.z);
        if (!ground) continue;
        const surface = polarSurfaceAt(W.toGlobal(p), inv.polarSpent);
        if (surface.kind) points.push({ ...p, y: ground.y, kind: surface.kind });
      }
      return points;
    });
    if (!options.length) throw Error('No harvestable loaded surface ice at ' + frame + ' arrival.');
    let after;
    for (const p of options) {
      await api.aimPoint(p);
      await page.waitForTimeout(150);
      await page.keyboard.press('KeyG');
      await page.waitForTimeout(500);
      after = await state();
      if (stablePolarJSON(before.surfaceIceSpent) !== stablePolarJSON(after.surfaceIceSpent)) break;
    }
    check(
      frame + '-surface-ice',
      stablePolarJSON(before.surfaceIceSpent) !== stablePolarJSON(after.surfaceIceSpent),
      {
        before: before.surfaceIceSpent,
        after: after.surfaceIceSpent,
        countsBefore: before.counts,
        countsAfter: after.counts,
      }
    );
    await checkpoint(frame + '-real-surface-harvest');
  }
  async function survey(frame) {
    if (has(frame + '-survey')) return;
    const before = await state();
    await close();
    await page.keyboard.press('KeyT');
    await page.getByTestId('ore-survey-panel').waitFor({ state: 'visible' });
    await page.getByTestId('ore-survey-button').click();
    const after = await waitState(
      (s) =>
        !s.productionBusy &&
        Object.values(s.production.ore?.deposits ?? {}).some((d) => d.frame === frame),
      15000
    );
    check(
      frame + '-survey',
      stablePolarJSON(before.counts) === stablePolarJSON(after.counts) &&
        stablePolarJSON(before.production.ore.delivered) ===
          stablePolarJSON(after.production.ore.delivered),
      {
        countsBefore: before.counts,
        countsAfter: after.counts,
        veins: Object.values(after.production.ore.deposits).filter((d) => d.frame === frame),
      }
    );
    await close();
    await checkpoint(frame + '-survey');
  }
  async function plan(frame, itemId, storageId) {
    return page.evaluate(
      async ({ frame, itemId, storageId }) => {
        const prod = (await import('/src/stores/productionStore.ts')).useProductionStore().data;
        const buildings = (await import('/src/stores/buildingStore.ts')).useBuildingStore()
          .placedBuildings;
        const { oreToEngine, engineToOre } = await import('/src/models/terrain/OreCoordinates.ts');
        const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
        const { isExcavatedSector } = await import('/src/models/terrain/ExcavationSupport.ts');
        const rootPoint = (id) => {
          const root = window.scene.getTransformNodeByName('placed_' + id + '_root');
          if (!root?.isEnabled()) return null;
          const p = root.getAbsolutePosition();
          return { x: p.x, y: p.y, z: p.z };
        };
        const sites = buildings
          .map((b) => ({ ...b, local: rootPoint(b.id) }))
          .filter((b) => b.local);
        const storage = storageId && sites.find((b) => b.id === storageId)?.local;
        const radius = (id) => BuildRegistry.getById(id)?.footprintRadius ?? 2;
        function safe(p, id, extra = []) {
          const r = radius(id),
            ground = window.terrainManager?.sampleHeightAtEngine(p.x, p.z);
          if (!ground) return null;
          const metric = engineToOre({ ...p, y: ground.y });
          if (isExcavatedSector(prod.excavation, metric.x, metric.z, r + 3.6, frame)) return null;
          if (
            [...sites.map((s) => ({ ...s.local, r: radius(s.blueprintId) })), ...extra].some(
              (s) => Math.hypot(p.x - s.x, p.z - s.z) < r + s.r + 1.3
            )
          )
            return null;
          const ys = [
            [r, 0],
            [-r, 0],
            [0, r],
            [0, -r],
          ].map(([dx, dz]) => window.terrainManager.sampleHeightAtEngine(p.x + dx, p.z + dz)?.y);
          if (ys.some((y) => !Number.isFinite(y)) || Math.max(...ys) - Math.min(...ys) > 2.8)
            return null;
          return { ...p, y: ground.y, local: true };
        }
        const options = [];
        for (const vein of Object.values(prod.ore?.deposits ?? {})) {
          if (vein.frame !== frame || vein.itemId !== itemId || vein.capacity - vein.spent < 16)
            continue;
          const c = oreToEngine(vein);
          if (!c) continue;
          if (storage && Math.hypot(c.x - storage.x, c.z - storage.z) > 52) continue;
          if (storage)
            for (const existing of sites.filter((b) => b.blueprintId === 'excavator_01')) {
              const p = existing.local,
                distance = Math.hypot(c.x - p.x, c.z - p.z);
              if (
                distance >= 6 &&
                distance <= 23 &&
                Math.abs(c.y - p.y) <= 23 &&
                Math.hypot(p.x - storage.x, p.z - storage.z) < 68
              )
                options.push({
                  vein: vein.id,
                  miner: existing.id,
                  minerPoint: { ...p, local: true },
                  score: distance - 100,
                });
            }
          for (let n = 0; n < 32; n++) {
            const a = (n * Math.PI) / 16,
              dx = Math.cos(a),
              dz = Math.sin(a);
            const m = safe({ x: c.x + 9 * dx, z: c.z + 9 * dz }, 'excavator_01');
            if (!m || Math.abs(m.y - c.y) > 23) continue;
            if (storage && Math.hypot(m.x - storage.x, m.z - storage.z) >= 68) continue;
            const store = storage
              ? { ...storage, local: true }
              : safe({ x: c.x + 19 * dx, z: c.z + 19 * dz }, 'storage_depot_01', [
                  { ...m, r: radius('excavator_01') },
                ]);
            if (!store) continue;
            const rover = storage
              ? null
              : safe({ x: store.x - 7 * dz, z: store.z + 7 * dx }, 'hauler_01', [
                  { ...m, r: radius('excavator_01') },
                  { ...store, r: radius('storage_depot_01') },
                ]);
            if (!storage && !rover) continue;
            options.push({
              vein: vein.id,
              minerPoint: m,
              storagePoint: store,
              roverPoint: rover,
              score: storage ? Math.hypot(m.x - storage.x, m.z - storage.z) : Math.hypot(c.x, c.z),
            });
          }
        }
        options.sort((a, b) => a.score - b.score);
        return options[0] ?? null;
      },
      { frame, itemId, storageId }
    );
  }
  async function configure(frame) {
    const r = audit.regions[frame];
    await toggle(r.miner, false);
    await toggle(r.rover, false);
    await inspect(r.miner);
    await chooseOption(page.getByTestId('excavator-resource-target'), r.vein);
    await page.getByTestId('save-excavator-resource-target').click();
    await waitState((s) => !s.productionBusy && unit(s, r.miner)?.oreDepositId === r.vein, 10000);
    await close();
    await inspect(r.rover);
    if (unit(await state(), r.rover)?.cargo) {
      await page
        .getByRole('button', { name: 'Recover onboard cargo to inventory', exact: true })
        .click();
      await waitState((s) => !s.productionBusy && !unit(s, r.rover)?.cargo, 10000);
    }
    const panel = page.getByTestId('production-panel');
    await chooseOption(panel.getByRole('combobox', { name: 'Pickup buffer', exact: true }), r.miner);
    await chooseOption(panel
      .getByRole('combobox', { name: 'Drop-off buffer', exact: true }), r.storage);
    await chooseOption(panel.getByRole('combobox', { name: 'Cargo resource', exact: true }), r.item);
    await panel.getByRole('button', { name: 'Save transport route', exact: true }).click();
    await waitState(
      (s) =>
        !s.productionBusy &&
        unit(s, r.rover)?.sourceId === r.miner &&
        unit(s, r.rover)?.destinationId === r.storage &&
        unit(s, r.rover)?.itemId === r.item,
      10000
    );
    await close();
    check(frame + '-paid-work-order', unit(await state(), r.miner).oreDepositId === r.vein, {
      ...r,
    });
    await checkpoint(frame + '-paid-work-order');
  }
  async function prepare(frame, item) {
    if (has(frame + '-paid-work-order')) return;
    let r = audit.regions[frame];
    if (!r) {
      const now = await state();
      const storage =
        frame === 'north' ? now.sites.find((s) => s.blueprintId === 'storage_depot_01')?.id : null;
      const rover =
        frame === 'north' ? now.sites.find((s) => s.blueprintId === 'hauler_01')?.id : null;
      const chosen = await plan(frame, item, storage);
      if (!chosen) throw Error('No safely buildable loaded ' + frame + ' ' + item + ' layout.');
      r = audit.regions[frame] = { ...chosen, item, storage, rover };
      await checkpoint(frame + '-planned');
    }
    if (!r.storage) {
      r.storage = await build('storage_depot_01', r.storagePoint);
      await checkpoint(frame + '-paid-storage');
    }
    if (!r.miner) {
      r.miner = await build('excavator_01', r.minerPoint);
      await toggle(r.miner, false);
      await checkpoint(frame + '-paid-miner');
    }
    if (!r.rover) {
      r.rover = await build('hauler_01', r.roverPoint);
      await toggle(r.rover, false);
      await checkpoint(frame + '-paid-rover');
    }
    await configure(frame);
  }
  async function contact(frame, name) {
    const reading = await readRenderedContacts(page),
      id = audit.regions[frame].rover;
    const context = unit(await state(), id);
    const rovers = reading.rovers.filter((r) => r.id === 'placed_' + id + '_root');
    const entry = {
      ...reading,
      renderFrame: reading.frame,
      frame,
      name,
      at: new Date().toISOString(),
      sourceLabel: report.label,
      runtimeSourceSha256: report.runtimeSourceSha256,
      stateObservedAfterProbe: {
        phase: context.motion?.phase,
        servicePhase: context.service?.phase ?? null,
        cargo: structuredClone(context.cargo ?? null),
        status: context.status,
      },
      rovers,
      summary: summarizeRenderedContacts(rovers),
    };
    audit.contacts.push(entry);
    if (entry.summary.result === 'fail')
      check(frame + '-' + name + '-wheel-contacts', false, entry);
    return entry;
  }
  async function stepAside(frame, reason) {
    const id = audit.regions[frame].rover;
    for (let attempt = 0; attempt < 2; attempt++) {
      const context = await page.evaluate(async (id) => {
        const scene = window.scene,
          root = scene.getTransformNodeByName('placed_' + id + '_root');
        const player = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
        const f = player.position,
          r = root.getAbsolutePosition();
        const foot = { x: f.x, y: f.y, z: f.z },
          rover = { x: r.x, y: r.y, z: r.z };
        const buildings = (await import('/src/stores/buildingStore.ts')).useBuildingStore()
          .placedBuildings;
        const registry = (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry;
        const state = (await import('/src/stores/productionStore.ts')).useProductionStore().data;
        const W = (await import('/src/models/terrain/WorldManager.ts')).default;
        const nav = (await import('/src/services/RoverService.ts')).sceneGroundNavigation(
          scene,
          false
        );
        const obstacles = buildings
          .filter((b) => b.id !== id)
          .flatMap((b) => {
            const node = scene.getTransformNodeByName('placed_' + b.id + '_root');
            if (!node?.isEnabled()) return [];
            const p = node.getAbsolutePosition();
            return [
              { x: p.x, z: p.z, radius: registry.getById(b.blueprintId)?.footprintRadius ?? 2 },
            ];
          });
        for (const o of nav.ground.obstacles)
          if (o.id !== 'player') {
            const p = W.toEngine({ x: o.x, y: 0, z: o.z });
            obstacles.push({ x: p.x, z: p.z, radius: o.radius });
          }
        const motion = state.units[id].motion;
        const route = [
          rover,
          ...(motion?.path ?? []).slice(motion?.waypoint ?? 0).map((p) => W.toEngine(p)),
        ];
        for (const endpoint of [state.units[id].sourceId, state.units[id].destinationId]) {
          const node = scene.getTransformNodeByName('placed_' + endpoint + '_root');
          if (node?.isEnabled()) route.push(node.getAbsolutePosition());
        }
        const candidates = [];
        for (const center of [rover, foot])
          for (const radius of [7, 9, 12])
            for (let n = 0; n < 24; n++) {
              const a = (n * Math.PI) / 12,
                x = center.x + Math.cos(a) * radius,
                z = center.z + Math.sin(a) * radius;
              const samples = [
                [0, 0],
                [1, 0],
                [-1, 0],
                [0, 1],
                [0, -1],
              ].map(([dx, dz]) => window.terrainManager.sampleHeightAtEngine(x + dx, z + dz)?.y);
              if (
                samples.every(Number.isFinite) &&
                Math.max(...samples) - Math.min(...samples) < 0.7
              )
                candidates.push({ x, y: samples[0], z });
            }
        return {
          foot,
          rover,
          route: route.map((p) => ({ x: p.x, z: p.z })),
          obstacles,
          candidates,
        };
      }, id);
      const reachable = await findReachablePolarOperatorPosition(
        rankPolarOperatorPositions(context),
        (goal) =>
          page.evaluate(async (goal) => {
            // Match the runner's human planner, including its geographic/native sampler.
            const { planGroundRoute } = await import('/src/models/machines/GroundNavigation.ts');
            const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
            const sites = (await import('/src/stores/buildingStore.ts')).useBuildingStore()
              .placedBuildings;
            const foot = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
            const nav = (await import('/src/services/RoverService.ts')).sceneGroundNavigation(
              window.scene
            );
            const W = (await import('/src/models/terrain/WorldManager.ts')).default;
            const sample = (p) => nav.ground.sample(W.toGlobal({ x: p.x, y: 0, z: p.z }));
            const obstacles = sites
              .filter(
                (s) => !['hauler_01', 'landing_pad_01', 'terrain_pad_01'].includes(s.blueprintId)
              )
              .map((s) => ({
                id: s.id,
                x: s.position.x,
                z: s.position.z,
                radius: BuildRegistry.getById(s.blueprintId).footprintRadius,
              }));
            const environment = {
              sample,
              obstacles: [
                ...obstacles,
                ...nav.ground.obstacles
                  .filter((o) => o.id !== 'player')
                  .map((o) => {
                    const p = W.toEngine({ x: o.x, y: 0, z: o.z });
                    return { ...o, x: p.x, z: p.z };
                  }),
              ],
              profile: { radius: 0.65, clearance: 0.2, speed: 2, maxGrade: 0.45 },
            };
            const from = { x: foot.position.x, y: foot.position.y, z: foot.position.z };
            const route = planGroundRoute(
              from,
              { ...goal, y: sample(goal) ?? foot.position.y },
              environment
            );
            return { status: route.status, reason: route.reason };
          }, goal)
      );
      event('operator-standing-route-trials', { frame, reason, attempt, trials: reachable.trials });
      const chosen = reachable.point;
      if (!chosen)
        throw Error(
          'No native safe operator standing point has a ready human walking route (24 bounded trials).'
        );
      await api.walkTo({ x: chosen.x, y: chosen.y, z: chosen.z, local: true });
      const after = await page.evaluate((id) => {
        const f = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_')).position;
        const r = window.scene
          .getTransformNodeByName('placed_' + id + '_root')
          .getAbsolutePosition();
        return {
          foot: { x: f.x, y: f.y, z: f.z },
          rover: { x: r.x, y: r.y, z: r.z },
          distance: Math.hypot(f.x - r.x, f.z - r.z),
        };
      }, id);
      event('operator-stepped-aside', {
        frame,
        reason,
        attempt,
        chosen,
        after,
        input: 'normal walkTo keyboard controls',
      });
      if (after.distance >= 5) return;
    }
    throw Error('Terr-A has not cleared the rover by five metres.');
  }
  async function aimRoverOffCenter(id) {
    const view = await page.evaluate((id) => {
      const root = window.scene.getTransformNodeByName('placed_' + id + '_root');
      const camera = window.scene.activeCamera;
      if (!root?.isEnabled() || !camera) return null;
      const p = root.getAbsolutePosition(),
        c = camera.globalPosition ?? camera.position;
      return {
        rover: { x: p.x, y: p.y, z: p.z },
        camera: { x: c.x, z: c.z, yaw: camera.rotation?.y ?? 0 },
      };
    }, id);
    if (!view) return null;
    const framing = polarRoverAimTarget(view);
    await api.aimPoint(framing.point, 1.4);
    return framing;
  }
  async function runDelivery(frame, suffix) {
    if (
      audit.motion.some((window) =>
        canReusePolarDeliveryWindow(window, {
          frame,
          suffix,
          runtimeSourceSha256: report.runtimeSourceSha256,
          stagePassed: has(frame + '-' + suffix + '-motion-no-measured-failures'),
        })
      )
    )
      return;
    const r = audit.regions[frame];
    if (frame === 'south') {
      const egress = await egressKnownStorageRoof(
        { ...api, log: event },
        { storageId: r.storage, label: frame + '-' + suffix + '-storage-arrival' }
      );
      if (egress.needed) {
        (audit.arrivalEgress ??= []).push(egress);
        await checkpoint(frame + '-' + suffix + '-ordinary-roof-egress');
      }
    }
    await toggle(r.rover, false);
    const extractionKey = frame + '-' + suffix + '-new-extraction';
    const extractionBefore = await state(),
      produced = unit(extractionBefore, r.miner).produced?.[r.item] ?? 0,
      reserve = extractionBefore.production.ore.deposits[r.vein];
    const plan = polarOreExtractionPlan(
      has(extractionKey),
      unit(extractionBefore, r.miner).stock[r.item] ?? 0,
      reserve.capacity - reserve.spent
    );
    // Previously proved extraction remains historical evidence. Reuse its real stock.
    if (plan.productionNeeded > 0) {
      await toggle(r.miner, true);
      await waitReal(
        frame + '-' + suffix + '-extraction',
        (s) =>
          (unit(s, r.miner).produced?.[r.item] ?? 0) >= produced + plan.productionNeeded &&
          (unit(s, r.miner).stock[r.item] ?? 0) >= plan.stockTarget,
        150000
      );
    }
    await toggle(r.miner, false);
    await waitState((s) => !s.productionBusy, 10000);
    const before = await state(),
      b = unit(before, r.rover),
      base = delivered(before, r.item);
    if (!plan.reuseEvidence) {
      check(
        extractionKey,
        before.production.ore.deposits[r.vein].spent > reserve.spent &&
          before.production.ore.deposits[r.vein].spent <= reserve.capacity,
        {
          before: reserve,
          after: before.production.ore.deposits[r.vein],
          stock: unit(before, r.miner).stock,
        }
      );
    } else
      event(frame + '-' + suffix + '-paid-extraction-reused', {
        originalProof: audit.checks.find((c) => c.id === extractionKey && c.result === 'pass'),
        stockBefore: unit(extractionBefore, r.miner).stock[r.item] ?? 0,
        stockAfter: unit(before, r.miner).stock[r.item] ?? 0,
        additionalProduction: (unit(before, r.miner).produced?.[r.item] ?? 0) - produced,
      });
    await inspect(r.rover);
    await close();
    await stepAside(frame, suffix + '-before-observation-setup');
    // Ordinary camera controls keep Terr-A smaller in the frame and the cargo
    // bed visible. Both collectors remain paused during this presentation setup.
    if (!(await aimRoverOffCenter(r.rover)))
      throw Error('Observation rover is not available in the current scene.');
    await page.mouse.move(640, 400);
    for (let step = 0; step < 10; step++) {
      await page.mouse.wheel(0, 100);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(2000);
    const framing = await aimRoverOffCenter(r.rover);
    if (!framing) throw Error('Observation rover is not available after zoom.');
    event('rover-observation-framing', {
      frame,
      window: suffix,
      input: 'ten normal zoom-out wheel steps',
      targetHeightM: 1.4,
      reaimSeconds: 1,
      targetOffsetM: framing.offsetM,
      targetOffset: framing.offset,
      targetOffsetDirection: framing.direction,
      targetOffsetBasis: framing.basis,
      aimTarget: framing.point,
      quietReaimUsesSameOffset: true,
    });
    const route = await readPolarRouteDiagnostic(page, r.rover);
    audit.routes ??= [];
    audit.routes.push({ frame, window: suffix, at: new Date().toISOString(), diagnostic: route });
    await checkpoint(frame + '-' + suffix + '-loading-route');
    if (route.actualPlan.status !== 'ready')
      throw Error('Paid loading route unavailable: ' + route.actualPlan.reason);
    await contact(frame, suffix + '-departure');
    const limits = await page.evaluate(async () => {
      const { ROVER_DRIVE } = await import('/src/models/machines/GroundNavigation.ts');
      return {
        maxSpeed: ROVER_DRIVE.speed,
        maxAngularSpeed: ROVER_DRIVE.maxAngularSpeed,
        acceleration: ROVER_DRIVE.acceleration,
        deceleration: ROVER_DRIVE.braking,
        trackHalfWidth: ROVER_DRIVE.trackHalfWidth,
      };
    });
    await toggle(r.rover, true);
    await stepAside(frame, suffix + '-after-enable-console');
    const preparationStartedMs = Date.now();
    const preparedFraming = await aimRoverOffCenter(r.rover);
    await page.waitForTimeout(2000);
    event('quiet-motion-preparation', {
      frame,
      window: suffix,
      preparationStartedMs,
      settledMs: Date.now(),
      settleDurationMs: 2000,
      framing: preparedFraming,
      input: 'ordinary off-center aim before fixed recording',
    });
    const clipStartedMs = Date.now(),
      clipDeadlineMs = polarMotionClipDeadline(clipStartedMs);
    event('quiet-motion-window-declared', {
      frame,
      window: suffix,
      startedMs: clipStartedMs,
      deadlineMs: clipDeadlineMs,
      durationMs: 18000,
      checkpointWork: 'outside clip',
    });
    await startRoverMotionObservation(page, { roverId: r.rover, maxSamples: 30000 });
    let nextAim = clipStartedMs + 1000,
      after,
      observation,
      score,
      motionEntry;
    try {
      while (Date.now() < clipDeadlineMs) {
        if (Date.now() >= nextAim) {
          await aimRoverOffCenter(r.rover);
          nextAim = Date.now() + 1000;
        }
        const remaining = clipDeadlineMs - Date.now();
        if (remaining > 0) await page.waitForTimeout(Math.min(250, remaining));
      }
    } finally {
      observation = await stopRoverMotionObservation(page, r.rover);
      score = scoreRoverMotion(observation, limits);
      motionEntry = {
        frame,
        window: suffix,
        sourceLabel: report.label,
        runtimeRoot: report.runtimeRoot,
        runtimeSourceSha256: report.runtimeSourceSha256,
        limits,
        score,
        observation,
        deliveryCompleted: false,
        clip: {
          startedMs: clipStartedMs,
          deadlineMs: clipDeadlineMs,
          stoppedMs: Date.now(),
          declaredDurationMs: 18000,
        },
        at: new Date().toISOString(),
      };
      audit.motion.push(motionEntry);
    }
    // Full real haul/charging wait and periodic evidence writes occur after the fixed clip.
    after = await waitReal(
      frame + '-' + suffix + '-delivery',
      (s) => delivered(s, r.item) >= base + 4,
      360000
    );
    await page.waitForTimeout(6000);
    after = await state();
    motionEntry.deliveryCompleted = true;
    await contact(frame, suffix + '-post-delivery');
    const a = unit(after, r.rover),
      distance = (a.motion?.odometer ?? 0) - (b.motion?.odometer ?? 0);
    const wheelWork = distance + (a.motion?.turnOdometer ?? 0) - (b.motion?.turnOdometer ?? 0);
    const energyUsed =
      (b.energyWh ?? 200) + (a.chargedWh ?? 0) - (b.chargedWh ?? 0) - (a.energyWh ?? 200);
    const expected = (wheelWork * 2000) / (3600 * limits.maxSpeed);
    check(
      frame + '-' + suffix + '-delivery',
      delivered(after, r.item) >= base + 4 &&
        distance > 0 &&
        Math.abs(energyUsed - expected) < 0.03 &&
        unit(after, r.miner).oreDepositId === r.vein,
      {
        before: { delivered: base, produced, reserve, rover: b },
        after: {
          delivered: delivered(after, r.item),
          produced: unit(after, r.miner).produced?.[r.item],
          reserve: after.production.ore.deposits[r.vein],
          rover: a,
          storage: unit(after, r.storage).stock,
        },
        distance,
        wheelWork,
        energyUsed,
        expected,
        motionStatus: score.status,
      }
    );
    check(frame + '-' + suffix + '-motion-no-measured-failures', score.assessed.failed === 0, {
      score,
      serviceCoverage: score.coverage?.servicePhases ?? [],
      scope: observation.visibilityScope,
    });
    await checkpoint(frame + '-' + suffix + '-physical-delivery');
  }
  async function holdAndFreeze(frame) {
    if (has(frame + '-cargo-frozen')) return;
    const r = audit.regions[frame];
    await toggle(r.rover, false);
    await toggle(r.miner, false);
    const alreadyHeld = unit(await state(), r.rover).cargo;
    if (alreadyHeld?.itemId === r.item && alreadyHeld.quantity > 0) {
      await waitState((s) => isPolarRoverParked(s, r.rover), 30000);
      event('existing-paid-cargo-frozen', {
        frame,
        cargo: alreadyHeld,
        input: 'ordinary pause only; no unpause, walking or mining',
      });
    } else
      for (let attempt = 0; attempt < 2; attempt++) {
        await toggle(r.rover, false);
        if ((unit(await state(), r.miner).stock[r.item] ?? 0) < 4) {
          await toggle(r.miner, true);
          await waitReal(
            frame + '-cargo-stock-topup',
            (s) => (unit(s, r.miner).stock[r.item] ?? 0) >= 4,
            120000
          );
        }
        await toggle(r.miner, false);
        await stepAside(frame, 'before-cargo-unpause-' + attempt);
        await toggle(r.rover, true);
        await stepAside(frame, 'after-cargo-enable-console-' + attempt);
        await waitReal(
          frame + '-real-onboard-cargo',
          (s) => unit(s, r.rover)?.cargo?.itemId === r.item && unit(s, r.rover).cargo.quantity > 0,
          120000
        );
        await toggle(r.rover, false);
        await toggle(r.miner, false);
        await waitState((s) => isPolarRoverParked(s, r.rover), 30000);
        if (unit(await state(), r.rover).cargo) break;
      }
    const saved = await state();
    check(
      frame + '-cargo-frozen',
      unit(saved, r.rover).cargo?.itemId === r.item &&
        unit(saved, r.rover).cargo.quantity > 0 &&
        saved.colony.disabled[r.miner] &&
        isPolarRoverParked(saved, r.rover),
      { miner: unit(saved, r.miner), rover: unit(saved, r.rover) }
    );
    r.freeze = polarCustodySnapshot(saved, r);
    r.regionalFreeze = polarRegionalCustody(saved, r, frame);
    await checkpoint(frame + '-cargo-frozen');
  }
  async function carrySouthMaterials() {
    if (has('south-materials-carried')) return;
    const storage = audit.regions.north.storage;
    async function ensure(name, id, q) {
      let s = await state(),
        missing = q - (s.counts[name] ?? 0);
      if (missing <= 0) return;
      const stock = unit(s, storage).stock[id] ?? 0;
      if (stock) await transfer(storage, id, Math.min(stock, missing), 'withdraw');
      s = await state();
      missing = q - (s.counts[name] ?? 0);
      if (missing <= 0) return;
      if (name === 'Iron') {
        const raw = missing * 2,
          have = s.counts['Iron Ore'] ?? 0,
          bank = unit(s, storage).stock.iron_ore ?? 0;
        if (have + bank >= raw) {
          if (have < raw) await transfer(storage, 'iron_ore', raw - have, 'withdraw');
          await craft('refine_iron_ore', missing);
        } else {
          await ensure('Regolith', 'regolith', missing * 3);
          await craft('refine_iron', missing);
        }
      } else if (name === 'Wire') {
        const batches = Math.ceil(missing / 3);
        await ensure('Iron', 'iron', batches * 2);
        await craft('craft_wire', batches);
      } else if (name === 'Silicon Wafer') {
        await ensure('Silicon', 'silicon', 2);
        await craft('craft_silicon_wafer', Math.ceil(missing / 2));
      } else if (name === 'Power Core') {
        await ensure('Wire', 'wire', 3);
        await ensure('Iron', 'iron', 2);
        await ensure('Silicon Wafer', 'silicon_wafer', 1);
        await craft('craft_power_core', 1);
      } else throw Error('Insufficient paid carried ' + name);
      if (((await state()).counts[name] ?? 0) < q)
        throw Error('Paid material preparation failed for ' + name);
    }
    await ensure('Power Core', 'power_core', 1);
    await ensure('Wire', 'wire', 4);
    await ensure('Iron', 'iron', 9);
    await ensure('Regolith', 'regolith', 20);
    const packed = await state();
    check(
      'south-materials-carried',
      (packed.counts.Iron ?? 0) >= 9 &&
        (packed.counts.Wire ?? 0) >= 4 &&
        (packed.counts['Power Core'] ?? 0) >= 1 &&
        (packed.counts.Regolith ?? 0) >= 10,
      { counts: packed.counts, source: unit(packed, storage).stock }
    );
    await checkpoint('south-paid-materials-carried');
  }
  function checkRegionalNorth(id, s) {
    const r = audit.regions.north,
      result = comparePolarRegionalCustody(r.regionalFreeze, polarRegionalCustody(s, r, 'north'));
    check(id, result.pass, result);
  }
  async function travel(id, frame, siteId) {
    if (has(id)) return;
    await close();
    const before = await state();
    const selection = await chooseAtlasDestination(page, frame, { siteId, log: event });
    const proof = await trustedAtlasTransfer(api, selection);
    audit.travel.push({ id, ...proof });
    const s = await state();
    const finite = comparePolarFiniteBudgets(before, s);
    check(id + '-finite-budgets', finite.pass, finite);
    const anchors = compareInactiveSiteAnchors(before, s);
    check(id + '-inactive-anchors', anchors.pass, anchors);
    const irrigation = comparePolarIrrigation(before, s);
    check(id + '-irrigation', irrigation.pass, irrigation);
    check(id, s.spatial.chart === frame, { proof });
    await checkpoint(id);
  }
  if (!has('north-cargo-frozen')) {
    await pauseCollectors();
    await harvestIce('north');
    await survey('north');
    await prepare('north', 'iron_ore');
    await runDelivery('north', 'initial');
    await carrySouthMaterials();
    await holdAndFreeze('north');
  }
  if (!has('north-to-raster-custody')) {
    await travel('north-to-raster', 'raster');
    const r = audit.regions.north,
      result = comparePolarCustody(r.freeze, polarCustodySnapshot(await state(), r));
    check('north-to-raster-custody', result.pass, result);
    await checkpoint('north-ledger-in-raster');
  }
  if (!has('raster-to-south-custody')) {
    await travel('raster-to-south', 'south');
    const r = audit.regions.north,
      result = comparePolarCustody(r.freeze, polarCustodySnapshot(await state(), r));
    check('raster-to-south-custody', result.pass, result);
    await checkpoint('north-ledger-on-south-arrival');
  }
  if (!has('south-cargo-frozen')) {
    await harvestIce('south');
    await survey('south');
    await prepare('south', 'silica_ore');
    await runDelivery('south', 'initial');
    await holdAndFreeze('south');
  }
  if (!has('north-preserved-through-south-work')) {
    checkRegionalNorth('north-preserved-through-south-work', await state());
    const s = await state();
    audit.combinedFreeze = {
      north: polarCustodySnapshot(s, audit.regions.north),
      south: polarCustodySnapshot(s, audit.regions.south),
    };
    check(
      'nonempty-polar-ledgers',
      Object.keys(s.surfaceIceSpent).length >= 2 &&
        ['north', 'south'].every((frame) =>
          Object.values(s.production.excavation.patches).some(
            (p) => p.frame === frame && p.cuts.length > 0
          )
        ),
      {
        ice: s.surfaceIceSpent,
        patches: Object.entries(s.production.excavation.patches).map(([id, p]) => ({
          id,
          frame: p.frame,
          cuts: p.cuts.length,
        })),
      }
    );
    await checkpoint('combined-ore-csg-ice-custody');
  }
  async function checkCombined(id) {
    const s = await state(),
      results = Object.fromEntries(
        ['north', 'south'].map((frame) => [
          frame,
          comparePolarCustody(
            audit.combinedFreeze[frame],
            polarCustodySnapshot(s, audit.regions[frame])
          ),
        ])
      );
    check(
      id,
      Object.values(results).every((r) => r.pass),
      results
    );
    await checkpoint(id);
  }
  const landingPad = initial.sites.find((s) => s.blueprintId === 'landing_pad_01')?.id;
  if (!has('south-to-north-custody')) {
    await travel('south-to-north', 'north', landingPad);
    await checkCombined('south-to-north-custody');
  }
  if (!has('reload-custody')) {
    const before = await state();
    await page.reload();
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned, null, {
      timeout: 90000,
    });
    await waitState((s) => !s.app.isWorldLoading && !s.productionBusy, 90000);
    await api.observe?.();
    await waitPolarNativeTerrain(page);
    const finite = comparePolarFiniteBudgets(before, await state());
    check('reload-finite-budgets', finite.pass, finite);
    const anchors = compareInactiveSiteAnchors(before, await state());
    check('reload-inactive-anchors', anchors.pass, anchors);
    const irrigation = comparePolarIrrigation(before, await state());
    check('reload-irrigation', irrigation.pass, irrigation);
    await checkCombined('reload-custody');
  }
  await runDelivery('north', 'resumed');
  await toggle(audit.regions.north.rover, false);
  await toggle(audit.regions.north.miner, false);
  if (!has('return-south-for-resume'))
    await travel('return-south-for-resume', 'south', audit.regions.south.storage);
  await runDelivery('south', 'resumed');
  await toggle(audit.regions.south.rover, false);
  await toggle(audit.regions.south.miner, false);
  if (!has('final-return-north')) await travel('final-return-north', 'north', landingPad);
  const final = await state();
  check('healthy-paid-colony', final.colony.settlers >= 4 && !final.colony.shortage?.active, {
    settlers: final.colony.settlers,
    shortage: final.colony.shortage,
    grid: final.grid,
  });
  audit.serviceCoverage = audit.motion.some((w) => (w.score.coverage?.servicePhases ?? []).length)
    ? 'observed phases recorded per window'
    : 'unmeasured: no optional service loop added';
  for (const frame of ['north', 'south']) {
    const windows = audit.motion.filter(
      (w) => w.frame === frame && w.runtimeSourceSha256 === report.runtimeSourceSha256
    );
    check(
      frame + '-measured-motion-coverage',
      windows.some((w) => w.score.status === 'assessed-gates-pass'),
      {
        required:
          'At least one real hauling window with all six rendered motion gates assessed and passed',
        windows: windows.map((w) => ({
          window: w.window,
          status: w.score.status,
          assessed: w.score.assessed,
          metrics: w.score.metrics,
          gaps: w.score.gaps,
          unmeasured: w.score.unmeasured,
        })),
      }
    );
    const contacts = audit.contacts.filter(
      (c) => c.frame === frame && c.runtimeSourceSha256 === report.runtimeSourceSha256
    );
    check(
      frame + '-measured-wheel-contacts',
      contacts.length >= 2 && contacts.every((c) => c.summary.result === 'pass'),
      contacts.map((c) => ({ name: c.name, sourceLabel: c.sourceLabel, summary: c.summary }))
    );
  }
  audit.quality = {
    contacts: audit.contacts.map((c) => ({ frame: c.frame, name: c.name, ...c.summary })),
    service: audit.serviceCoverage,
    scope:
      'Measured turning, acceleration, wheel arcs and trace coverage required at both poles. Frame gaps and absent service transitions remain explicit.',
  };
  audit.completed = true;
  report.completed = true;
  await checkpoint('completed');
}
