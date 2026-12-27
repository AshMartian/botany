/** Deterministic survey equipment bookkeeping. Callers commit this state together with discoveries and power payments. */
export type SurveyFrame = 'raster' | 'north' | 'south';
export interface SurveyPoint {
  x: number;
  y: number;
  z: number;
}
export type ScannerMode = 'Nearby' | 'Directional';
export type SurveyDeviceKind = 'scanner' | 'controller' | 'scout';
export type SurveyDeviceStatus =
  | 'Ready'
  | 'Launching'
  | 'Surveying'
  | 'Returning'
  | 'Charging'
  | 'Recovery';
export interface SurveyFootprint {
  kind: 'circle' | 'cone';
  origin: SurveyPoint;
  radius: number;
  frame: SurveyFrame;
  direction?: { x: number; z: number };
  angleDegrees?: number;
}
export interface WaterSignal {
  key: string;
  x: number;
  z: number;
  frame: SurveyFrame;
  left: number;
}
export interface SurveyDiscovery {
  ordinal: number;
  source: 'scanner' | 'scout';
  stackId: string;
  footprint: SurveyFootprint;
  waterFootprint?: SurveyFootprint;
}
export interface SurveyMission {
  id: string;
  frame: SurveyFrame;
  origin: SurveyPoint;
  target: SurveyPoint;
  footprint: SurveyFootprint;
  elapsed: number;
  launchSeconds: number;
  surveySeconds: number;
  returnSeconds: number;
  returnFrom: SurveyPoint;
}
export interface SurveyDevice {
  kind: SurveyDeviceKind;
  status: SurveyDeviceStatus;
  charge: number;
  launches: number;
  chargeStationId?: string;
  mission?: SurveyMission;
}
export interface SurveyEquipmentState {
  version: 1;
  devices: Record<string, SurveyDevice>;
  waterSignals: Record<string, WaterSignal>;
  history: SurveyDiscovery[];
  lastOrdinal: number;
  chargedKwh?: number;
}
export interface OwnedSurveyItem {
  stackId: string;
  id: string;
  quantity: number;
}
export interface SurveyAchievements {
  dug?: boolean;
  green?: boolean;
  landed?: boolean;
}
export const SURVEY_DEVICE_ITEMS = {
  scanner: 'scanner',
  controller: 'survey_controller',
  scout: 'survey_scout',
} as const;
export const SCANNER_MODES = {
  Nearby: { radius: 24, cost: 1, durationMs: 1500 },
  Directional: { radius: 48, cost: 2, durationMs: 3000, angleDegrees: 30 },
} as const;
export const SCOUT_TARGET_RANGE = 72;
export const SCOUT_SURVEY_RADIUS = 36;
export const SCOUT_SURVEY_SECONDS = 8;
export const MAX_SURVEY_HISTORY = 128;
export const MAX_WATER_SIGNALS = 4096;
const MAX_COORDINATE = 1e9;
const ACTIVE = ['Launching', 'Surveying', 'Returning'] as const;
const record = (v: unknown): v is Record<string, unknown> =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v));
const number = (v: unknown, low = -MAX_COORDINATE, high = MAX_COORDINATE): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= low && v <= high;
const integer = (v: unknown, low = 0, high = MAX_COORDINATE): v is number =>
  number(v, low, high) && Number.isInteger(v);
const key = (v: unknown): v is string =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= 256 &&
  !['__proto__', 'constructor', 'prototype'].includes(v);
const frame = (v: unknown): v is SurveyFrame => ['raster', 'north', 'south'].includes(v as string);
const point = (v: unknown): v is SurveyPoint =>
  record(v) && number(v.x) && number(v.y) && number(v.z);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const distance = (a: SurveyPoint, b: SurveyPoint) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const capacity = (kind: SurveyDeviceKind) => (kind === 'scanner' ? 8 : kind === 'scout' ? 100 : 0);
const active = (d: SurveyDevice) => (ACTIVE as readonly string[]).includes(d.status);
export function newSurveyEquipment(): SurveyEquipmentState {
  return { version: 1, devices: {}, waterSignals: {}, history: [], lastOrdinal: 0, chargedKwh: 0 };
}
export function validSurveyFootprint(v: unknown): v is SurveyFootprint {
  if (!record(v) || !point(v.origin) || !frame(v.frame) || !number(v.radius, 0.01, 96))
    return false;
  if (v.kind === 'circle') return v.direction === undefined && v.angleDegrees === undefined;
  return (
    v.kind === 'cone' &&
    record(v.direction) &&
    number(v.direction.x, -1, 1) &&
    number(v.direction.z, -1, 1) &&
    Math.abs(Math.hypot(v.direction.x, v.direction.z) - 1) < 1e-6 &&
    number(v.angleDegrees, 1, 180)
  );
}
function validMission(v: unknown): v is SurveyMission {
  return (
    record(v) &&
    key(v.id) &&
    frame(v.frame) &&
    point(v.origin) &&
    point(v.target) &&
    point(v.returnFrom) &&
    validSurveyFootprint(v.footprint) &&
    v.footprint.frame === v.frame &&
    v.footprint.kind === 'circle' &&
    v.footprint.radius === SCOUT_SURVEY_RADIUS &&
    distance(v.footprint.origin, v.target) < 1e-6 &&
    distance(v.origin, v.target) <= SCOUT_TARGET_RANGE + 1e-6 &&
    number(v.elapsed, 0, 60) &&
    number(v.launchSeconds, 2, 14) &&
    v.surveySeconds === SCOUT_SURVEY_SECONDS &&
    number(v.returnSeconds, 2, 14)
  );
}
export function validSurveyEquipment(v: unknown): v is SurveyEquipmentState {
  if (
    !record(v) ||
    v.version !== 1 ||
    !record(v.devices) ||
    !record(v.waterSignals) ||
    !Array.isArray(v.history) ||
    v.history.length > MAX_SURVEY_HISTORY ||
    !integer(v.lastOrdinal) ||
    (v.chargedKwh !== undefined && !number(v.chargedKwh, 0, 1e9))
  )
    return false;
  if (
    Object.keys(v.devices).length > 1024 ||
    Object.keys(v.waterSignals).length > MAX_WATER_SIGNALS
  )
    return false;
  for (const [id, d] of Object.entries(v.devices)) {
    if (
      !key(id) ||
      !record(d) ||
      !['scanner', 'controller', 'scout'].includes(d.kind as string) ||
      !['Ready', 'Launching', 'Surveying', 'Returning', 'Charging', 'Recovery'].includes(
        d.status as string
      ) ||
      !number(d.charge, 0, capacity(d.kind as SurveyDeviceKind)) ||
      !integer(d.launches)
    )
      return false;
    if (d.status === 'Charging' ? !key(d.chargeStationId) : d.chargeStationId !== undefined)
      return false;
    if (d.mission !== undefined && (!validMission(d.mission) || d.kind !== 'scout')) return false;
    if (d.kind !== 'scout' && !['Ready', 'Charging'].includes(d.status as string)) return false;
    if ((ACTIVE as readonly unknown[]).includes(d.status) !== (d.mission !== undefined))
      return false;
    if (d.mission !== undefined) {
      const m = d.mission as SurveyMission;
      if (d.launches < 1 || m.id !== id + '/' + d.launches) return false;
      const duration =
        d.status === 'Launching'
          ? m.launchSeconds
          : d.status === 'Surveying'
            ? m.surveySeconds
            : m.returnSeconds;
      if (m.elapsed > duration + 1e-6) return false;
    }
  }
  for (const [id, signal] of Object.entries(v.waterSignals))
    if (
      !record(signal) ||
      !key(signal.key) ||
      !frame(signal.frame) ||
      id !== signal.frame + '/' + signal.key ||
      !number(signal.x) ||
      !number(signal.z) ||
      !number(signal.left, 0, 1e9)
    )
      return false;
  let previous = 0;
  for (const h of v.history) {
    if (
      !record(h) ||
      !integer(h.ordinal, 1, v.lastOrdinal) ||
      h.ordinal <= previous ||
      !['scanner', 'scout'].includes(h.source as string) ||
      !key(h.stackId) ||
      !validSurveyFootprint(h.footprint) ||
      (h.waterFootprint !== undefined &&
        (!validSurveyFootprint(h.waterFootprint) ||
          h.waterFootprint.frame !== h.footprint.frame ||
          distance(h.waterFootprint.origin, h.footprint.origin) > 1e-6))
    )
      return false;
    previous = h.ordinal;
  }
  return true;
}
export function restoreSurveyEquipment(value: unknown): SurveyEquipmentState {
  if (value === undefined) return newSurveyEquipment();
  if (!validSurveyEquipment(value))
    throw new Error(
      'Invalid survey equipment save. Owned devices, charge and missions retained for recovery.'
    );
  return copy(value);
}
function ownedKind(items: readonly OwnedSurveyItem[], id: string): SurveyDeviceKind {
  if (!key(id)) throw new Error('Select an owned survey device.');
  const matches = items.filter((item) => item.stackId === id);
  if (matches.length !== 1 || matches[0].quantity !== 1)
    throw new Error('Survey device ownership changed. Select one real device.');
  const kind = (Object.keys(SURVEY_DEVICE_ITEMS) as SurveyDeviceKind[]).find(
    (kind) => SURVEY_DEVICE_ITEMS[kind] === matches[0].id
  );
  if (!kind) throw new Error('This item is not survey equipment.');
  return kind;
}
export function ensureSurveyDevice(
  state: SurveyEquipmentState,
  items: readonly OwnedSurveyItem[],
  stackId: string
): SurveyEquipmentState {
  const kind = ownedKind(items, stackId),
    saved = state.devices[stackId];
  if (saved) {
    if (saved.kind !== kind)
      throw new Error('Survey device identity does not match its saved record.');
    return copy(state);
  }
  if (Object.keys(state.devices).length >= 1024)
    throw new Error('Survey device record limit reached.');
  const next = copy(state);
  next.devices[stackId] = { kind, charge: capacity(kind), status: 'Ready', launches: 0 };
  return next;
}
export function scannerFootprint(
  mode: ScannerMode,
  origin: SurveyPoint,
  direction?: { x: number; z: number },
  chart: SurveyFrame = 'raster'
): SurveyFootprint {
  if (!point(origin) || !frame(chart) || !Object.prototype.hasOwnProperty.call(SCANNER_MODES, mode))
    throw new Error('Choose a valid scan mode and loaded surface position.');
  if (mode === 'Nearby') return { kind: 'circle', origin: { ...origin }, frame: chart, radius: 24 };
  const length = direction && Math.hypot(direction.x, direction.z);
  if (!direction || !length || !Number.isFinite(length))
    throw new Error('Aim along the ground for a directional scan.');
  return {
    kind: 'cone',
    origin: { ...origin },
    frame: chart,
    radius: 48,
    direction: { x: direction.x / length, z: direction.z / length },
    angleDegrees: 30,
  };
}
export function containsSurveyPoint(
  footprint: SurveyFootprint,
  p: { x: number; z: number }
): boolean {
  if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return false;
  const x = p.x - footprint.origin.x,
    z = p.z - footprint.origin.z,
    d = Math.hypot(x, z);
  if (d > footprint.radius + 1e-6) return false;
  if (footprint.kind === 'circle' || d < 1e-9) return true;
  if (!footprint.direction || footprint.angleDegrees === undefined) return false;
  return (
    (x * footprint.direction.x + z * footprint.direction.z) / d >=
    Math.cos((footprint.angleDegrees * Math.PI) / 360) - 1e-9
  );
}
export function spendScannerCharge(
  state: SurveyEquipmentState,
  items: readonly OwnedSurveyItem[],
  stackId: string,
  mode: ScannerMode
): SurveyEquipmentState {
  const next = ensureSurveyDevice(state, items, stackId),
    d = next.devices[stackId];
  if (d.kind !== 'scanner') throw new Error('Equip the portable scanner.');
  if (!Object.prototype.hasOwnProperty.call(SCANNER_MODES, mode))
    throw new Error('Choose a scanner mode.');
  if (d.charge < SCANNER_MODES[mode].cost)
    throw new Error('Scanner battery low. Recharge at a powered station.');
  d.charge -= SCANNER_MODES[mode].cost;
  d.status = 'Ready';
  delete d.chargeStationId;
  return next;
}
export function scoutConcurrency(achievements: SurveyAchievements): number {
  return Math.min(
    3,
    1 + [achievements.dug, achievements.green, achievements.landed].filter(Boolean).length
  );
}
export function scoutLaunchCost(origin: SurveyPoint, target: SurveyPoint): number {
  if (!point(origin) || !point(target)) throw new Error('Choose a valid scout destination.');
  const range = distance(origin, target);
  if (range > SCOUT_TARGET_RANGE) throw new Error('Scout destination is beyond 72 m.');
  return Math.ceil(40 + (40 * range) / SCOUT_TARGET_RANGE);
}
export function launchSurveyScout(
  state: SurveyEquipmentState,
  items: readonly OwnedSurveyItem[],
  scoutId: string,
  controllerId: string,
  origin: SurveyPoint,
  target: SurveyPoint,
  chart: SurveyFrame,
  achievements: SurveyAchievements = {}
): SurveyEquipmentState {
  let next = ensureSurveyDevice(state, items, controllerId);
  if (next.devices[controllerId].kind !== 'controller')
    throw new Error('Equip the survey controller to dispatch scouts.');
  next = ensureSurveyDevice(next, items, scoutId);
  const d = next.devices[scoutId],
    cost = scoutLaunchCost(origin, target);
  if (!frame(chart)) throw new Error('Choose a valid terrain chart.');
  if (d.kind !== 'scout' || d.mission || d.status !== 'Ready')
    throw new Error('That scout is already away or awaiting recovery.');
  if (Object.values(next.devices).filter(active).length >= scoutConcurrency(achievements))
    throw new Error(
      'All scout mission slots are occupied. Wait for a return or unlock another slot.'
    );
  if (d.charge < cost)
    throw new Error(
      'Scout battery cannot cover the survey and return trip. Recharge at a powered station.'
    );
  d.charge -= cost;
  d.status = 'Launching';
  d.launches++;
  const seconds = 2 + distance(origin, target) / 6;
  d.mission = {
    id: scoutId + '/' + d.launches,
    frame: chart,
    origin: { ...origin },
    target: { ...target },
    returnFrom: { ...target },
    footprint: { kind: 'circle', origin: { ...target }, radius: SCOUT_SURVEY_RADIUS, frame: chart },
    elapsed: 0,
    launchSeconds: seconds,
    surveySeconds: SCOUT_SURVEY_SECONDS,
    returnSeconds: seconds,
  };
  return next;
}
export function scoutPosition(device: SurveyDevice): SurveyPoint | null {
  const m = device.mission;
  if (!m) return null;
  if (device.status === 'Surveying') return { ...m.target };
  const from = device.status === 'Returning' ? m.returnFrom : m.origin,
    to = device.status === 'Returning' ? m.origin : m.target,
    duration = device.status === 'Returning' ? m.returnSeconds : m.launchSeconds;
  const t = Math.max(0, Math.min(1, m.elapsed / duration));
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    z: from.z + (to.z - from.z) * t,
  };
}
export function advanceSurveyScouts(
  state: SurveyEquipmentState,
  seconds: number,
  environment: { frame: SurveyFrame; terrainReady: (mission: SurveyMission) => boolean }
): { state: SurveyEquipmentState; completed: SurveyMission[] } {
  if (!number(seconds, 0, 60) || !frame(environment.frame))
    throw new Error('Invalid scout simulation step.');
  const next = copy(state),
    completed: SurveyMission[] = [];
  for (const d of Object.values(next.devices)) {
    if (
      !d.mission ||
      !active(d) ||
      d.mission.frame !== environment.frame ||
      !environment.terrainReady(copy(d.mission))
    )
      continue;
    let remaining = seconds;
    while (d.mission && remaining > 0) {
      const m = d.mission,
        duration =
          d.status === 'Launching'
            ? m.launchSeconds
            : d.status === 'Surveying'
              ? m.surveySeconds
              : m.returnSeconds;
      const used = Math.min(remaining, Math.max(0, duration - m.elapsed));
      m.elapsed += used;
      remaining -= used;
      if (m.elapsed < duration - 1e-9) break;
      m.elapsed = 0;
      if (d.status === 'Launching') d.status = 'Surveying';
      else if (d.status === 'Surveying') {
        completed.push(copy(m));
        d.status = 'Returning';
      } else {
        d.status = 'Ready';
        delete d.mission;
      }
    }
  }
  return { state: next, completed };
}
export function recallSurveyScout(
  state: SurveyEquipmentState,
  stackId: string
): SurveyEquipmentState {
  const next = copy(state),
    d = next.devices[stackId];
  if (!d || d.kind !== 'scout' || !d.mission) throw new Error('That scout has no active mission.');
  if (d.status === 'Returning') return next;
  const position = scoutPosition(d);
  if (!position) throw new Error('Scout position is unavailable for recall.');
  d.mission.returnFrom = position;
  d.mission.returnSeconds = 2 + distance(position, d.mission.origin) / 6;
  d.mission.elapsed = 0;
  d.status = 'Returning';
  return next;
}
export function surveyChargeQuote(
  device: SurveyDevice,
  seconds: number
): { charge: number; kwh: number } {
  if (!number(seconds, 0, 60)) throw new Error('Invalid charging duration.');
  if (device.mission || device.status === 'Recovery' || device.kind === 'controller')
    return { charge: 0, kwh: 0 };
  const rate = device.kind === 'scanner' ? 8 / 60 : 100 / 30;
  const charge = Math.max(0, Math.min(capacity(device.kind) - device.charge, rate * seconds));
  return { charge, kwh: charge * 0.00025 };
}
export function chargeSurveyDevice(
  state: SurveyEquipmentState,
  items: readonly OwnedSurveyItem[],
  stackId: string,
  amount: number
): SurveyEquipmentState {
  const next = ensureSurveyDevice(state, items, stackId),
    d = next.devices[stackId];
  if (d.mission || d.status === 'Recovery')
    throw new Error('Return or recover the scout before charging.');
  if (!number(amount, 0, capacity(d.kind) - d.charge + 1e-9))
    throw new Error('Invalid survey battery charge payment.');
  d.charge = Math.min(capacity(d.kind), d.charge + amount);
  if (d.charge >= capacity(d.kind) - 1e-9) {
    d.charge = capacity(d.kind);
    d.status = 'Ready';
    delete d.chargeStationId;
  }
  return next;
}
export function recordSurveyDiscovery(
  state: SurveyEquipmentState,
  source: 'scanner' | 'scout',
  stackId: string,
  footprint: SurveyFootprint,
  signals: readonly WaterSignal[] = [],
  signalFootprint: SurveyFootprint = footprint
): SurveyEquipmentState {
  if (
    !['scanner', 'scout'].includes(source) ||
    !key(stackId) ||
    !validSurveyFootprint(footprint) ||
    !state.devices[stackId] ||
    state.devices[stackId].kind !== source
  )
    throw new Error('Survey discovery has no matching owned device record.');
  if (
    !validSurveyFootprint(signalFootprint) ||
    signalFootprint.frame !== footprint.frame ||
    distance(signalFootprint.origin, footprint.origin) > 1e-6
  )
    throw new Error('Water survey footprint does not match its discovery origin.');
  const next = copy(state);
  for (const signal of signals) {
    if (
      !key(signal.key) ||
      !frame(signal.frame) ||
      signal.frame !== footprint.frame ||
      !number(signal.x) ||
      !number(signal.z) ||
      !number(signal.left, 0, 1e9) ||
      !containsSurveyPoint(signalFootprint, signal)
    )
      throw new Error('Water signal is outside the confirmed survey footprint.');
    const id = signal.frame + '/' + signal.key;
    if (!next.waterSignals[id] && Object.keys(next.waterSignals).length >= MAX_WATER_SIGNALS)
      throw new Error('Survey signal record limit reached.');
    next.waterSignals[id] = { ...signal };
  }
  if (next.lastOrdinal >= MAX_COORDINATE) throw new Error('Survey history sequence limit reached.');
  next.history.push({
    ordinal: ++next.lastOrdinal,
    source,
    stackId,
    footprint: copy(footprint),
    ...(signalFootprint !== footprint ? { waterFootprint: copy(signalFootprint) } : {}),
  });
  next.history = next.history.slice(-MAX_SURVEY_HISTORY);
  return next;
}
