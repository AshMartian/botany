import { createHash } from 'node:crypto';

export const keys = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyN',
  'KeyB',
  'KeyT',
  'KeyM',
  'KeyI',
  'KeyF',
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
export function within(point, zone) {
  return (
    Number.isFinite(point?.x) &&
    Number.isFinite(point?.z) &&
    Math.hypot(point.x - zone.x, point.z - zone.z) <= zone.radius
  );
}
export function walkKey(target, position, right, forward) {
  const dx = target.x - position.x,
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
      (b) =>
        !b.owned &&
        b.blueprint === 'storage_depot_01' &&
        Math.hypot(b.x - s.position.x, b.z - s.position.z) < 320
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
