/** QA-only ordinary-input egress from the known paid atlas-arrival Storage roof. */
export function isStorageRoofArrival({ foot, support, terrainY }, storageId) {
  return (
    support?.id === storageId &&
    support.blueprintId === 'storage_depot_01' &&
    support.enabled === true &&
    Number.isFinite(terrainY) &&
    Number.isFinite(foot.soleY) &&
    Math.hypot(foot.x - support.x, foot.z - support.z) <= support.radius + 0.25 &&
    foot.soleY - terrainY > 0.5 &&
    foot.soleY - support.y <= 4.5
  );
}
export function arrivalHumanObstacleIds(sites, supportId) {
  return sites
    .filter(
      (s) =>
        s.id !== supportId &&
        !['hauler_01', 'landing_pad_01', 'terrain_pad_01'].includes(s.blueprintId)
    )
    .map((s) => s.id);
}
export function isClearOfArrivalRoof({ foot, support, terrainY }) {
  return (
    Number.isFinite(terrainY) &&
    Number.isFinite(foot.soleY) &&
    Math.hypot(foot.x - support.x, foot.z - support.z) >= support.radius + 0.9 &&
    Math.abs(foot.soleY - terrainY) <= 0.35
  );
}
export async function egressKnownStorageRoof(
  api,
  { storageId, label = 'south-storage-arrival' } = {}
) {
  const { page, log = () => {} } = api;
  if (!storageId) throw Error('Roof egress requires the known paid arrival Storage ID.');
  const read = () =>
    page.evaluate(async (id) => {
      const buildings = (await import('/src/stores/buildingStore.ts')).useBuildingStore()
        .placedBuildings;
      const registry = (await import('/src/models/building/BuildRegistry.ts')).BuildRegistry;
      const site = buildings.find((s) => s.id === id),
        root = window.scene.getTransformNodeByName('placed_' + id + '_root');
      const collider = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
      collider.computeWorldMatrix(true);
      const f = collider.position;
      const soleY = collider.getBoundingInfo().boundingBox.minimumWorld.y;
      if (!site || !root) throw Error('Known arrival Storage is unavailable.');
      const p = root.getAbsolutePosition();
      return {
        foot: { x: f.x, y: f.y, centerY: f.y, soleY, z: f.z },
        support: {
          id,
          blueprintId: site.blueprintId,
          enabled: root.isEnabled(),
          x: p.x,
          y: p.y,
          z: p.z,
          radius: registry.getById(site.blueprintId).footprintRadius,
        },
        terrainY: window.terrainManager.sampleHeightAtEngine(f.x, f.z)?.y,
      };
    }, storageId);
  const before = await read();
  if (!isStorageRoofArrival(before, storageId)) return { needed: false, before };
  const plan = await page.evaluate(async (id) => {
    const { planGroundRoute } = await import('/src/models/machines/GroundNavigation.ts');
    const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
    const sites = (await import('/src/stores/buildingStore.ts')).useBuildingStore().placedBuildings;
    const W = (await import('/src/models/terrain/WorldManager.ts')).default;
    const nav = (await import('/src/services/RoverService.ts')).sceneGroundNavigation(window.scene);
    const f = window.scene.meshes.find((m) => m.name.startsWith('playerFoot_')).position;
    const support = sites.find((s) => s.id === id);
    if (support?.blueprintId !== 'storage_depot_01')
      throw Error('Egress exception only applies to known Storage.');
    const p = window.scene.getTransformNodeByName('placed_' + id + '_root').getAbsolutePosition();
    const radius = BuildRegistry.getById(support.blueprintId).footprintRadius;
    const sample = (point) => nav.ground.sample(W.toGlobal({ x: point.x, y: 0, z: point.z }));
    // Same ordinary-human exclusions, plus this one starting support only.
    const obstacles = sites
      .filter(
        (s) =>
          s.id !== id && !['hauler_01', 'landing_pad_01', 'terrain_pad_01'].includes(s.blueprintId)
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
            const q = W.toEngine({ x: o.x, y: 0, z: o.z });
            return { ...o, x: q.x, z: q.z };
          }),
      ],
      profile: { radius: 0.65, clearance: 0.2, speed: 2, maxGrade: 0.45 },
    };
    const from = { x: f.x, y: f.y, z: f.z },
      trials = [];
    for (const offset of [2, 3, 4])
      for (let n = 0; n < 24; n++) {
        const a = (n * Math.PI) / 12,
          x = p.x + Math.cos(a) * (radius + offset),
          z = p.z + Math.sin(a) * (radius + offset),
          y = sample({ x, z });
        if (y === null || !Number.isFinite(y)) continue;
        const route = planGroundRoute(from, { x, y, z }, environment);
        trials.push({ goal: { x, y, z }, status: route.status, reason: route.reason });
        if (route.status === 'ready')
          return { supportId: id, extraIgnoredObstacleIds: [id], points: route.points, trials };
      }
    throw Error(
      'No loaded human egress route outside the known Storage roof: ' + JSON.stringify(trials)
    );
  }, storageId);
  log('storage-roof-egress-planned', {
    label,
    before,
    plan,
    input:
      'ordinary aim and keyboard; only starting Storage footprint omitted from QA route planning',
  });
  await api.capture?.(label + '-roof-before-egress');
  const started = Date.now(),
    samples = [],
    deadline = started + 20000;
  let hops = 0,
    stalled = 0;
  try {
    for (const point of plan.points.slice(1)) {
      while (Date.now() < deadline) {
        const observation = await read();
        samples.push({ at: new Date().toISOString(), ...observation });
        if (Math.hypot(observation.foot.x - point.x, observation.foot.z - point.z) < 0.65) break;
        await api.aimPoint(point, 0.8);
        await page.keyboard.down('KeyW');
        await page.waitForTimeout(200);
        await page.keyboard.up('KeyW');
        const after = await read(),
          travel = Math.hypot(after.foot.x - observation.foot.x, after.foot.z - observation.foot.z);
        stalled = travel < 0.015 ? stalled + 1 : 0;
        if (stalled >= 4 && hops < 2) {
          await page.keyboard.down('KeyW');
          await page.keyboard.press('Space');
          await page.waitForTimeout(200);
          await page.keyboard.up('KeyW');
          hops++;
          stalled = 0;
        }
        if (stalled >= 8)
          throw Error('Normal roof egress blocked by live collision; no pose changes attempted.');
      }
      if (Date.now() >= deadline)
        throw Error('Normal roof egress exceeded its twenty-second movement bound.');
    }
  } finally {
    await page.keyboard.up('KeyW');
  }
  let after = await read();
  for (let n = 0; n < 20 && !isClearOfArrivalRoof(after); n++) {
    await page.waitForTimeout(250);
    after = await read();
  }
  if (!isClearOfArrivalRoof(after))
    throw Error('Roof egress did not reach clear native ground: ' + JSON.stringify(after));
  const proof = {
    needed: true,
    label,
    before,
    after,
    plan,
    samples,
    hops,
    elapsedMs: Date.now() - started,
    input: 'normal aimPoint, KeyW and bounded Space; no actor pose, terrain or clearance writes',
    fullHumanPlannerRestored: true,
  };
  log('storage-roof-egress-completed', proof);
  return proof;
}
