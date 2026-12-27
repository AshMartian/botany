// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  newSurveyEquipment,
  restoreSurveyEquipment,
  validSurveyEquipment,
  ensureSurveyDevice,
  scannerFootprint,
  containsSurveyPoint,
  spendScannerCharge,
  scoutConcurrency,
  launchSurveyScout,
  advanceSurveyScouts,
  recallSurveyScout,
  scoutPosition,
  surveyChargeQuote,
  chargeSurveyDevice,
  recordSurveyDiscovery,
  type SurveyDevice,
} from '@/models/terrain/SurveyEquipment';
const origin = { x: 0, y: 0, z: 0 },
  target = { x: 36, y: 0, z: 0 };
const items = [
  { id: 'scanner', stackId: 'scanner-1', quantity: 1 },
  { id: 'survey_controller', stackId: 'control-1', quantity: 1 },
  ...['a', 'b', 'c', 'd'].map((id) => ({
    id: 'survey_scout',
    stackId: 'scout-' + id,
    quantity: 1,
  })),
];
const ready = { frame: 'raster' as const, terrainReady: () => true };
const launch = (state = newSurveyEquipment(), id = 'scout-a', achievements = {}) =>
  launchSurveyScout(state, items, id, 'control-1', origin, target, 'raster', achievements);
describe('survey equipment ownership and exact scan geometry', () => {
  it('starts optional old saves empty and only initializes one real device', () => {
    expect(restoreSurveyEquipment(undefined)).toEqual(newSurveyEquipment());
    const blank = newSurveyEquipment();
    expect(() => ensureSurveyDevice(blank, [], 'scanner-1')).toThrow(/ownership/);
    expect(() => ensureSurveyDevice(blank, [...items, items[0]], 'scanner-1')).toThrow(/ownership/);
    const owned = ensureSurveyDevice(blank, items, 'scanner-1');
    expect(blank.devices).toEqual({});
    expect(owned.devices['scanner-1'].charge).toBe(8);
    const spent = spendScannerCharge(owned, items, 'scanner-1', 'Directional');
    expect(spent.devices['scanner-1'].charge).toBe(6);
    expect(ensureSurveyDevice(spent, items, 'scanner-1').devices['scanner-1'].charge).toBe(6);
    expect(() =>
      ensureSurveyDevice(spent, [{ ...items[0], id: 'survey_scout' }], 'scanner-1')
    ).toThrow(/identity/);
  });
  it('samples a horizontal circle and a normalized forward cone', () => {
    const near = scannerFootprint('Nearby', origin, undefined, 'north');
    expect(containsSurveyPoint(near, { x: 24, z: 0 })).toBe(true);
    expect(containsSurveyPoint(near, { x: 24.01, z: 0 })).toBe(false);
    const aimed = scannerFootprint('Directional', origin, { x: 2, z: 0 });
    expect(aimed.direction).toEqual({ x: 1, z: 0 });
    expect(aimed.angleDegrees).toBe(30);
    expect(containsSurveyPoint(aimed, { x: 48, z: 0 })).toBe(true);
    expect(containsSurveyPoint(aimed, { x: 0, z: 10 })).toBe(false);
    expect(containsSurveyPoint(aimed, { x: -10, z: 0 })).toBe(false);
    expect(containsSurveyPoint(aimed, { x: 10, z: 10 * Math.tan((15 * Math.PI) / 180) })).toBe(
      true
    );
    expect(containsSurveyPoint(aimed, { x: 10, z: 10 * Math.tan((16 * Math.PI) / 180) })).toBe(
      false
    );
    expect(() => scannerFootprint('Directional', origin, { x: 0, z: 0 })).toThrow(/Aim/);
  });
  it('refuses a depleted scanner and a transferred device without changing charge', () => {
    let state = newSurveyEquipment();
    for (let i = 0; i < 4; i++)
      state = spendScannerCharge(state, items, 'scanner-1', 'Directional');
    expect(state.devices['scanner-1'].charge).toBe(0);
    expect(() => spendScannerCharge(state, items, 'scanner-1', 'Nearby')).toThrow(/battery/);
    expect(() => spendScannerCharge(state, [], 'scanner-1', 'Nearby')).toThrow(/ownership/);
  });
});
describe('persisted survey scout missions', () => {
  it('reserves one physical scout and all round-trip charge before departure', () => {
    const blank = newSurveyEquipment(),
      state = launch(blank);
    expect(blank.devices).toEqual({});
    expect(state.devices['scout-a'].charge).toBe(40);
    expect(state.devices['scout-a'].status).toBe('Launching');
    expect(items).toHaveLength(6);
    expect(() => launch(state)).toThrow(/already away/);
    expect(() => launch(state, 'scout-b')).toThrow(/slots/);
    expect(() =>
      launchSurveyScout(
        blank,
        items,
        'scout-a',
        'control-1',
        origin,
        { x: 73, y: 0, z: 0 },
        'raster'
      )
    ).toThrow(/72 m/);
    expect(validSurveyEquipment(state)).toBe(true);
  });
  it('allows achievement concurrency up to three and never stacks beyond it', () => {
    expect(scoutConcurrency({})).toBe(1);
    expect(scoutConcurrency({ dug: true })).toBe(2);
    expect(scoutConcurrency({ dug: true, green: true, landed: true })).toBe(3);
    let state = launch();
    state = launch(state, 'scout-b', { dug: true });
    state = launch(state, 'scout-c', { dug: true, green: true });
    expect(() => launch(state, 'scout-d', { dug: true, green: true, landed: true })).toThrow(
      /slots/
    );
  });
  it('saves progress, pauses chart/terrain gaps, and publishes one completion only', () => {
    let state = launch();
    state = advanceSurveyScouts(state, 3, ready).state;
    const stored = restoreSurveyEquipment(JSON.parse(JSON.stringify(state)));
    expect(stored).toEqual(state);
    expect(scoutPosition(stored.devices['scout-a'])?.x).toBeCloseTo(13.5);
    expect(advanceSurveyScouts(stored, 30, { ...ready, frame: 'north' }).state).toEqual(stored);
    expect(advanceSurveyScouts(stored, 30, { ...ready, terrainReady: () => false }).state).toEqual(
      stored
    );
    let step = advanceSurveyScouts(stored, 5, ready);
    expect(step.state.devices['scout-a'].status).toBe('Surveying');
    expect(step.completed).toHaveLength(0);
    step = advanceSurveyScouts(step.state, 8, ready);
    expect(step.completed).toHaveLength(1);
    expect(step.state.devices['scout-a'].status).toBe('Returning');
    step = advanceSurveyScouts(step.state, 8, ready);
    expect(step.completed).toHaveLength(0);
    expect(step.state.devices['scout-a']).toEqual({
      kind: 'scout',
      status: 'Ready',
      charge: 40,
      launches: 1,
    });
    expect(() => launch(step.state)).toThrow(/battery/);
    expect(validSurveyEquipment(step.state)).toBe(true);
  });
  it('recalls from its actual flight position, yields no survey and refunds no charge', () => {
    const launched = advanceSurveyScouts(launch(), 4, ready).state;
    const recalled = recallSurveyScout(launched, 'scout-a');
    expect(scoutPosition(recalled.devices['scout-a'])).toEqual(
      scoutPosition(launched.devices['scout-a'])
    );
    expect(recalled.devices['scout-a'].charge).toBe(40);
    expect(validSurveyEquipment(recalled)).toBe(true);
    const done = advanceSurveyScouts(recalled, 30, ready);
    expect(done.completed).toHaveLength(0);
    expect(done.state.devices['scout-a'].mission).toBeUndefined();
  });
  it('a failed external save leaves the original available and cannot duplicate an item', () => {
    const original = ensureSurveyDevice(newSurveyEquipment(), items, 'scout-a');
    const preview = launch(original);
    expect(original.devices['scout-a'].status).toBe('Ready');
    expect(original.devices['scout-a'].charge).toBe(100);
    expect(preview.devices['scout-a'].status).toBe('Launching');
    expect(Object.keys(preview.devices).filter((k) => k.startsWith('scout-'))).toEqual(['scout-a']);
  });
});
describe('paid charging and saved signals', () => {
  it('quotes actual charge energy, requires payment integration, and cannot charge an airborne scout', () => {
    const state = spendScannerCharge(newSurveyEquipment(), items, 'scanner-1', 'Directional');
    const quote = surveyChargeQuote(state.devices['scanner-1'], 60);
    expect(quote).toEqual({ charge: 2, kwh: 0.0005 });
    state.devices['scanner-1'].status = 'Charging';
    state.devices['scanner-1'].chargeStationId = 'replicator-1';
    expect(validSurveyEquipment(state)).toBe(true);
    const charged = chargeSurveyDevice(state, items, 'scanner-1', quote.charge);
    expect(charged.devices['scanner-1'].charge).toBe(8);
    expect(charged.devices['scanner-1'].chargeStationId).toBeUndefined();
    const airborne = launch();
    expect(surveyChargeQuote(airborne.devices['scout-a'], 30).charge).toBe(0);
    expect(() => chargeSurveyDevice(airborne, items, 'scout-a', 1)).toThrow(/Return/);
    const empty: SurveyDevice = { kind: 'scout', status: 'Ready', charge: 0, launches: 0 };
    expect(surveyChargeQuote(empty, 30)).toEqual({ charge: 100, kwh: 0.025 });
  });
  it('saves exact confirmed footprints and separates water signals by chart', () => {
    let state = ensureSurveyDevice(newSurveyEquipment(), items, 'scanner-1');
    state = recordSurveyDiscovery(
      state,
      'scanner',
      'scanner-1',
      scannerFootprint('Nearby', origin),
      [{ key: '0,0', x: 12, z: 0, frame: 'raster', left: 12 }]
    );
    state = recordSurveyDiscovery(
      state,
      'scanner',
      'scanner-1',
      scannerFootprint('Nearby', origin, undefined, 'north'),
      [{ key: '0,0', x: 12, z: 0, frame: 'north', left: 7 }]
    );
    expect(Object.keys(state.waterSignals)).toHaveLength(2);
    expect(state.history.map((h) => h.ordinal)).toEqual([1, 2]);
    expect(restoreSurveyEquipment(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(() =>
      recordSurveyDiscovery(state, 'scanner', 'scanner-1', scannerFootprint('Nearby', origin), [
        { key: 'bad', x: 25, z: 0, frame: 'raster', left: 1 },
      ])
    ).toThrow(/outside/);
    expect(state.history).toHaveLength(2);
  });
  it.each([NaN, Infinity, -1])(
    'rejects malformed charge %s without silently resetting ownership',
    (charge) => {
      const state = ensureSurveyDevice(newSurveyEquipment(), items, 'scanner-1');
      state.devices['scanner-1'].charge = charge;
      expect(validSurveyEquipment(state)).toBe(false);
      expect(() => restoreSurveyEquipment(state)).toThrow(/retained/);
    }
  );
  it('rejects malformed missions and charge station references', () => {
    const state = launch();
    state.devices['scout-a'].mission!.target.x = 1e20;
    expect(validSurveyEquipment(state)).toBe(false);
    const charging = ensureSurveyDevice(newSurveyEquipment(), items, 'scanner-1');
    charging.devices['scanner-1'].status = 'Charging';
    expect(validSurveyEquipment(charging)).toBe(false);
  });
});

it('saves a separate upgraded water footprint without extending ore coverage', () => {
  const state = ensureSurveyDevice(newSurveyEquipment(), items, 'scanner-1');
  const ore = scannerFootprint('Nearby', origin),
    water = { ...ore, radius: 48 };
  const result = recordSurveyDiscovery(
    state,
    'scanner',
    'scanner-1',
    ore,
    [{ key: '3,0', x: 42, z: 0, frame: 'raster', left: 4 }],
    water
  );
  expect(result.history[0].footprint.radius).toBe(24);
  expect(result.history[0].waterFootprint?.radius).toBe(48);
  expect(result.waterSignals['raster/3,0'].left).toBe(4);
  expect(validSurveyEquipment(result)).toBe(true);
  result.chargedKwh = 0.002;
  expect(restoreSurveyEquipment(result).chargedKwh).toBe(0.002);
  result.chargedKwh = Infinity;
  expect(validSurveyEquipment(result)).toBe(false);
});
