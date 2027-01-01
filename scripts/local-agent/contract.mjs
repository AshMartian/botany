import { createHash } from 'node:crypto';

export const keys = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyN',
  'KeyB',
  'KeyT',
  'KeyC',
  'KeyR',
  'KeyL',
  'KeyZ',
  'KeyX',
  'KeyM',
  'KeyI',
  'KeyF',
  'KeyG',
  'KeyE',
  'KeyQ',
  'Space',
  'Escape',
  'Tab',
  ...Array.from({ length: 10 }, (_, i) => 'Digit' + i),
]);
export const movement = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'KeyE', 'KeyF', 'KeyQ']);
export function localURL(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error('The game and inference endpoints must be local HTTP URLs.');
  return url;
}
export function mapDistance(a, b) {
  return Math.hypot(mapDelta(a.x, b.x), a.z - b.z);
}
export function mapDelta(from, to) {
  return ((((to - from + MAP_WIDTH / 2) % MAP_WIDTH) + MAP_WIDTH) % MAP_WIDTH) - MAP_WIDTH / 2;
}
export function within(point, zone) {
  return (
    Number.isFinite(point?.x) &&
    Number.isFinite(point?.z) &&
    mapDistance(point, zone) <= zone.radius
  );
}
export function walkKey(target, position, right, forward) {
  const dx = mapDelta(position.x, target.x),
    dz = target.z - position.z;
  const determinant = right.x * forward.z - right.z * forward.x;
  if (Math.abs(determinant) < 0.01) throw Error('Movement calibration is obstructed.');
  const r = (dx * forward.z - dz * forward.x) / determinant;
  const f = (dz * right.x - dx * right.z) / determinant;
  return Math.abs(r) > Math.abs(f) ? (r > 0 ? 'KeyD' : 'KeyA') : f > 0 ? 'KeyW' : 'KeyS';
}
export function validateAction(a) {
  if (!a || typeof a !== 'object') throw Error('An action object is required.');
  if (
    ![
      'key',
      'hold',
      'click',
      'fill',
      'ground',
      'hold_mouse',
      'drag',
      'scroll',
      'inspect',
      'wait',
      'checkpoint',
      'reload',
    ].includes(a.action)
  )
    throw Error('Unknown player action.');
  if (['key', 'hold'].includes(a.action) && !keys.has(a.key)) throw Error('Unknown game key.');
  if (
    a.action === 'hold' &&
    (!movement.has(a.key) || !Number.isInteger(a.ms) || a.ms < 50 || a.ms > 3000)
  )
    throw Error('Movement holds must be 50–3000 ms.');
  if (a.action === 'wait' && (!Number.isFinite(a.seconds) || a.seconds < 0 || a.seconds > 15))
    throw Error('Wait must be 0–15 seconds.');
  if (['click', 'scroll', 'fill'].includes(a.action) && !/^[0-9]+:[0-9]+$/.test(a.ref ?? ''))
    throw Error('Use a current observation reference.');
  if (a.action === 'scroll' && (!Number.isFinite(a.dy) || Math.abs(a.dy) > 600))
    throw Error('Scroll limit is 600 pixels.');
  if (['ground', 'drag', 'hold_mouse'].includes(a.action) && ![a.x, a.y].every(Number.isFinite))
    throw Error('Screen coordinates are required.');
  if (a.action === 'drag' && (![a.dx, a.dy].every(Number.isFinite) || Math.hypot(a.dx, a.dy) > 500))
    throw Error('Drag limit is 500 pixels.');
  if (
    a.action === 'fill' &&
    (typeof a.text !== 'string' || a.text.length > 80 || /[\r\n]/.test(a.text))
  )
    throw Error('UI field text must be one short line.');
  if (a.action === 'hold_mouse' && (!Number.isInteger(a.ms) || a.ms < 50 || a.ms > 3000))
    throw Error('Pointer holds must be 50–3000 ms.');
  return a;
}
export function progressKey(s) {
  // Time, animation and weather passing alone are not evidence of player progress.
  return createHash('sha256')
    .update(
      JSON.stringify({
        position: [Math.round(s.position.x), Math.round(s.position.z)],
        pack: s.pack,
        owned: s.owned,
        ui: s.ui.replace(/[+-]?\d+(?:\.\d+)?/g, '#'),
        units: s.units,
        waypoint: s.navigation?.waypoint,
        name: s.identity?.name,
        ship: s.ship
          ? {
              mode: s.ship.mode,
              landed: s.ship.landed,
              busy: s.ship.busy,
              position:
                s.ship.position &&
                [s.ship.position.x, s.ship.position.y, s.ship.position.z].map((v) =>
                  Math.round(v * 10)
                ),
            }
          : null,
        camera: s.camera
          ? {
              name: s.camera.name,
              position: [s.camera.position.x, s.camera.position.y, s.camera.position.z].map((v) =>
                Math.round(v * 10)
              ),
              rotation: s.camera.rotation
                ? [s.camera.rotation.x, s.camera.rotation.y, s.camera.rotation.z].map((v) =>
                    Math.round(v * 100)
                  )
                : null,
            }
          : null,
      })
    )
    .digest('hex');
}
export function buildAllowed(s, zone) {
  if (!within(s.position, zone)) throw Error('Walk to the outpost zone before spending materials.');
  if (s.materials?.sources.some((source) => !source.owned))
    throw Error('Nearby shared storage is excluded from this player’s campaign budget.');
  if (
    s.sites.some(
      (b) => !b.owned && b.blueprint === 'storage_depot_01' && mapDistance(b, s.position) < 320
    )
  )
    throw Error('Move beyond existing depots to keep the starting construction budget separate.');
}
export const readonlyInspectorButtons = new Set([
  'Operate',
  'Inventory',
  'Connections',
  'Manage',
  'Close building inspector',
  'Grove',
  'Garden',
  'Network',
]);

export function playerName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 24 || /[\u0000-\u001f\u007f-\u009f]/.test(value))
    throw Error('Use a callsign of 1–24 characters without line breaks.');
  return name;
}
// Raster dimensions from PlanetTopology. Polar terrain uses reprojected RAW tiles,
// so a rectangular longitude/latitude pack cannot guarantee its coverage.
export const MAP_WIDTH = 18432,
  MAP_HEIGHT = 9216,
  CAP_CHART_EDGE = 1280;
export const MAX_TERRAIN_RADIUS = 3;
const TILE = 128,
  COLUMNS = MAP_WIDTH / TILE;

export function cachedTarget(manifest, x, z, radius = MAX_TERRAIN_RADIUS) {
  if (![x, z].every(Number.isFinite)) throw Error('Finite global map coordinates are required.');
  if (x < 0 || x >= MAP_WIDTH || z < 0 || z >= MAP_HEIGHT)
    throw Error('Destination is outside the Mars map.');
  if (z <= CAP_CHART_EDGE || z >= MAP_HEIGHT - CAP_CHART_EDGE)
    throw Error('Polar flight is outside prepared offline terrain. Choose a nonpolar destination.');
  if (!Number.isInteger(radius) || radius < 1 || radius > MAX_TERRAIN_RADIUS)
    throw Error('Unsupported terrain quality radius.');
  const tx = Math.floor(x / TILE),
    tz = Math.floor(z / TILE);
  // Match TerrainManager.terrainNeighborhood, including low quality's diagonals.
  for (let dx = -radius; dx <= radius; dx++)
    for (let dz = -radius; dz <= radius; dz++) {
      if (dx * dx + dz * dz > Math.max(2, radius * radius)) continue;
      const column = (tx + dx + COLUMNS) % COLUMNS;
      if (!manifest[`patch_${tz + dz}_${column}.raw`])
        throw Error(
          'Destination is outside prepared offline terrain. Extend the terrain pack before flight.'
        );
    }
  return { x, z };
}

// A suborbital transfer loads its destination directly. For short, piloted
// approaches (<400 m), flight remains in continuous terrain instead.
export function cachedFlight(manifest, state, destination) {
  if (state.terrainChart && state.terrainChart !== 'raster')
    throw Error('Polar flight requires reprojected terrain.');
  const target = cachedTarget(manifest, destination.x, destination.z, state.terrainRadius);
  const from = state.ship?.position;
  if (!state.ship?.piloting) return target;
  if (
    ![from?.x, from?.z].every(Number.isFinite) ||
    from.x < 0 ||
    from.x >= MAP_WIDTH ||
    from.z < 0 ||
    from.z >= MAP_HEIGHT
  )
    throw Error('Wait for the ship position before engaging autopilot.');
  const end = target.x + Math.round((from.x - target.x) / MAP_WIDTH) * MAP_WIDTH;
  if (Math.hypot(end - from.x, target.z - from.z) >= 400) return target;
  // Check every tile in the short approach box, including across the seam.
  const left = Math.floor(Math.min(from.x, end) / TILE);
  const right = Math.floor(Math.max(from.x, end) / TILE);
  const top = Math.floor(Math.min(from.z, target.z) / TILE);
  const bottom = Math.floor(Math.max(from.z, target.z) / TILE);
  for (let i = left; i <= right; i++)
    for (let j = top; j <= bottom; j++)
      cachedTarget(
        manifest,
        (((i + COLUMNS) % COLUMNS) + 0.5) * TILE,
        (j + 0.5) * TILE,
        state.terrainRadius
      );
  return target;
}

export function cachedWalk(manifest, state, destination) {
  if (state.terrainChart && state.terrainChart !== 'raster')
    throw Error('Polar walking requires reprojected terrain.');
  const from = cachedTarget(manifest, state.position?.x, state.position?.z, state.terrainRadius);
  const target = cachedTarget(manifest, destination.x, destination.z, state.terrainRadius);
  if (mapDistance(from, target) > 512)
    throw Error('Choose a walking waypoint within 512 m, or use native Pioneer flight.');
  const end = from.x + mapDelta(from.x, target.x);
  const left = Math.floor(Math.min(from.x, end) / TILE),
    right = Math.floor(Math.max(from.x, end) / TILE),
    top = Math.floor(Math.min(from.z, target.z) / TILE),
    bottom = Math.floor(Math.max(from.z, target.z) / TILE);
  for (let i = left; i <= right; i++)
    for (let j = top; j <= bottom; j++)
      cachedTarget(
        manifest,
        ((((i % COLUMNS) + COLUMNS) % COLUMNS) + 0.5) * TILE,
        (j + 0.5) * TILE,
        state.terrainRadius
      );
  return target;
}

export function cachedAutopilot(manifest, state) {
  if (!state.navigation?.waypoint) throw Error('Set a waypoint before engaging autopilot.');
  return cachedFlight(manifest, state, state.navigation.waypoint);
}

// Arrival belongs to the observed actor, not just a remotely parked ship.
// Geographic points must be finite and inside the raster before wrapping X.
export function flightOutcome(state, target, feedback = state?.ship?.error || '') {
  const ship = state?.ship;
  const valid = (point) =>
    Number.isFinite(point?.x) &&
    Number.isFinite(point?.z) &&
    point.x >= 0 &&
    point.x < MAP_WIDTH &&
    point.z >= 0 &&
    point.z < MAP_HEIGHT;
  const distance = (point) => (valid(target) && valid(point) ? mapDistance(point, target) : null);
  const distanceRemaining = distance(ship?.position ?? ship?.anchor);
  const actorDistanceRemaining = distance(state?.position);
  const active = !!(ship?.busy || (ship?.piloting && ship.mode === 'autopilot'));
  const arrived =
    !active &&
    !!ship?.landed &&
    distanceRemaining !== null &&
    distanceRemaining < 46 &&
    actorDistanceRemaining !== null &&
    actorDistanceRemaining < 46;
  return {
    status: arrived ? 'arrived' : valid(target) && !feedback && active ? 'in-flight' : 'blocked',
    arrived,
    distanceRemaining,
    actorDistanceRemaining,
    ship,
    feedback,
  };
}

export function allowedWhilePaused(body) {
  return (
    body.operator === true &&
    (['view', 'name', 'waypoint'].includes(body.command) ||
      (body.command === 'quest' && ['open', 'close', 'track'].includes(body.action)) ||
      (body.command === 'act' && ['inspect', 'checkpoint'].includes(body.action)))
  );
}

export function guardPlayerButton(name) {
  if (/fly\s+shuttle\s+to\s+destination/i.test(name))
    throw Error('Use fly_to with verified offline coordinates and explicit risk acknowledgement.');
  if (
    /leave colony|leave mission|exit game|return to (?:main )?menu|delete save|reset colony|clear data/i.test(
      name
    )
  )
    throw Error('Leaving or resetting the campaign is an operator action.');
}

export function guardInteraction(key, s, zone) {
  if (!['KeyE', 'KeyQ', 'KeyF', 'KeyG'].includes(key)) return;
  if (s.ship?.piloting) {
    if (key === 'KeyF' || key === 'KeyG')
      throw Error('Land and exit the ship before ground interactions.');
    return; // E and Q roll the ship.
  }
  if (key === 'KeyG' && !s.polarHarvest)
    throw Error('G requires a targeted polar ice deposit. Use the F prompt for ordinary regolith.');
  if (!within(s.position, zone)) throw Error('Interaction is restricted to the outpost zone.');
  if (s.sites.some((b) => !b.owned && mapDistance(b, s.position) < 20))
    throw Error('Move clear of other players’ structures before interacting.');
  if (s.placing && key === 'KeyF') buildAllowed(s, zone);
}

export function progressTracker(initial) {
  let previous = progressKey(initial),
    unchanged = 0;
  return (after, operator) => {
    const key = progressKey(after);
    unchanged = operator || key !== previous ? 0 : unchanged + 1;
    previous = key;
    return unchanged;
  };
}

export function interactionSnapshot(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, 20).flatMap((row) => {
    if (!row || typeof row.text !== 'string' || typeof row.key !== 'string' || !/^[A-Z0-9]$/i.test(row.key)) return [];
    const result = { text: row.text.slice(0, 240), key: row.key.toUpperCase(), disabled: !!row.disabled };
    for (const key of ['targetId', 'alias', 'detail', 'resourceItemId', 'resourceIntent'])
      if (typeof row[key] === 'string') result[key] = row[key].slice(0, 240);
    for (const key of ['resourceDelta', 'cooldownReadyAt', 'cooldownDurationMs'])
      if (Number.isFinite(row[key])) result[key] = row[key];
    if (typeof row.pending === 'boolean') result.pending = row.pending;
    return [result];
  });
}
export function lookInput(body) {
  const dx = body.dx ?? 0, dy = body.dy ?? 80;
  if (![dx, dy].every(Number.isFinite) || Math.hypot(dx, dy) < 8 || Math.hypot(dx, dy) > 300)
    throw Error('Look requires a physical drag of 8–300 pixels. Positive dy looks down.');
  return { dx, dy };
}
export function gatherInput(body) {
  const item = body.item ?? 'regolith', strikes = body.strikes ?? 3, seconds = body.seconds ?? 10;
  if (typeof item !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(item) ||
      !Number.isInteger(strikes) || strikes < 1 || strikes > 3 || !Number.isFinite(seconds) || seconds < 1 || seconds > 10)
    throw Error('Gather requires an item ID, 1–3 strikes and a 1–10 second budget.');
  return { item, strikes, seconds };
}
export function gatherAction(s, item, zone) {
  if (s.placing || s.ship?.piloting || s.ship?.busy || s.view !== 'ground' || s.camera?.name !== 'player')
    throw Error('Return to the walking player and finish placement before gathering.');
  guardInteraction('KeyF', s, zone);
  const action = interactionSnapshot(s.interactions).find((a) => a.key === 'F' && a.resourceItemId === item &&
    (a.resourceDelta === undefined || a.resourceDelta > 0) && /^(collect|mine|dig|pickup)$/i.test(a.resourceIntent ?? '')) ?? null;
  if (action && s.sites.some((site) => site.id === action.targetId && !site.owned))
    throw Error('Gathering from another player’s structure is excluded.');
  return action;
}
export function packCount(pack, item) {
  return (pack ?? []).reduce((n, row) => n + (row.id === item && Number.isFinite(row.quantity) ? row.quantity : 0), 0);
}

// Self-contained so the same bounded observation runs inside the browser before
// serialization. New multiplayer fields never implicitly enter model context.
export function identitySnapshot(playerId, multiplayer = {}) {
  const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : null;
  const rows = Array.isArray(multiplayer?.peers) ? multiplayer.peers : [];
  return {
    id: text(playerId, 128),
    code: text(multiplayer?.code, 32),
    name: text(multiplayer?.name, 24),
    connection: text(multiplayer?.connection, 32),
    peerCount: rows.length,
    peers: rows.slice(0, 8).flatMap(peer => {
      if (!peer || typeof peer.id !== 'string') return [];
      const pose = {};
      for (const key of ['x', 'y', 'z', 'yaw'])
        if (Number.isFinite(peer.pose?.[key])) pose[key] = peer.pose[key];
      return [{ id: text(peer.id, 128), name: text(peer.name, 24), pose }];
    }),
  };
}
