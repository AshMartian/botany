import { describe, expect, it } from 'vitest';
import {
  assessLandingContacts,
  evaluateLandingTouchdown,
  LANDING_CONTACT_LIMITS,
  LANDING_FEET,
} from '@/models/starship/LandingContacts';
import {
  landingFeetOnPad,
  landingFeetFitPad,
  landingPadOccupied,
  landingPadsInFrame,
  LandingPadReservations,
} from '@/models/starship/LandingPads';
import { landingApproachClear, resolveLandingSite } from '@/models/starship/LandingSites';
const flat = () => 20;
const contact = () => assessLandingContacts({ x: 0, z: 0, height: flat });
const touchdown = (overrides: Partial<Parameters<typeof evaluateLandingTouchdown>[0]> = {}) =>
  evaluateLandingTouchdown({
    contacts: contact(),
    mass: 5000,
    gravity: 3.71,
    velocity: { x: 0, y: -0.5, z: 0 },
    pitch: 0,
    roll: 0,
    dt: 1 / 60,
    ...overrides,
  });

describe('independent Pioneer support contacts', () => {
  it('does not extend a selected pad into an infinite supporting plane', () => {
    const pad = { x: 100, z: 200 };
    expect(landingFeetOnPad({ x: 100, z: 200 }, pad, 0)).toBe(true);
    expect(landingFeetOnPad({ x: 101, z: 200 }, pad, 0)).toBe(false);
    expect(landingFeetOnPad({ x: 110, z: 200 }, pad, 0)).toBe(false);
  });
  it('accepts a measured mild slope with independent strokes, and rejects steep terrain', () => {
    const degrees = 5.8;
    const slope = assessLandingContacts({
      x: 0,
      z: 0,
      height: (x) => 20 + x * Math.tan((degrees * Math.PI) / 180),
    });
    expect(slope.safe).toBe(true);
    expect(slope.slopeDegrees).toBeCloseTo(degrees);
    expect(slope.roughness).toBeLessThan(1e-10);
    expect(
      slope.legs.every(
        (f) =>
          f.stroke >= LANDING_CONTACT_LIMITS.minStroke &&
          f.stroke <= LANDING_CONTACT_LIMITS.maxStroke &&
          f.embed <= LANDING_CONTACT_LIMITS.maxEmbedDepth
      )
    ).toBe(true);
    expect(new Set(slope.legs.map((f) => f.stroke)).size).toBe(3);
    expect(assessLandingContacts({ x: 0, z: 0, height: (x) => 20 + x * 0.2 }).reason).toBe('slope');
  });
  it('rejects unknown terrain, roughness and hollow load-bearing columns', () => {
    expect(assessLandingContacts({ x: 0, z: 0, height: () => null }).reason).toBe('unloaded');
    expect(
      assessLandingContacts({ x: 0, z: 0, height: (x, z) => (x === 0 && z === 0 ? 20.4 : 20) })
        .reason
    ).toBe('roughness');
    const cavity = assessLandingContacts({ x: 0, z: 0, height: flat, support: (p) => p.x >= 0 });
    expect(cavity.reason).toBe('cavity');
    expect(cavity.legs.filter((leg) => !leg.supported)).toHaveLength(1);
  });
  it('fits the existing concrete pad, does not drill it, and still checks underlying support', () => {
    const deck = assessLandingContacts({ x: 0, z: 0, height: flat, deckY: 20.3 });
    expect(deck.safe).toBe(true);
    expect(deck.legs.every((f) => f.embed === 0 && f.y === 20.3)).toBe(true);
    expect(
      assessLandingContacts({ x: 0, z: 0, height: flat, deckY: 20.3, support: () => false }).safe
    ).toBe(false);
    for (const yaw of [0, 0.3, Math.PI / 2, Math.PI]) expect(landingFeetFitPad(yaw)).toBe(true);
  });
  it('balances finite per-leg forces during a controlled touchdown', () => {
    const result = touchdown();
    expect(result.stable).toBe(true);
    expect(result.toppled).toBe(false);
    expect(result.supportMargin).toBeGreaterThan(1);
    expect(result.normalForces.every((leg) => Number.isFinite(leg.force) && leg.force > 0)).toBe(
      true
    );
    expect(Math.abs(result.torque.x) + Math.abs(result.torque.z)).toBeLessThan(1e-8);
    expect(result.impactSpeed).toBe(0.5);
    expect(result.verticalAcceleration).toBeGreaterThan(0);
  });
  it('detects COM outside the footprint and produces actual finite overturn acceleration', () => {
    const result = touchdown({ roll: 0.9, velocity: { x: 0, y: 0, z: 0 } });
    expect(result.toppled).toBe(true);
    expect(result.stable).toBe(false);
    expect(result.supportMargin).toBeLessThan(0);
    expect(result.overturnTorque).toBeGreaterThan(0);
    expect(Number.isFinite(result.angularAcceleration)).toBe(true);
    expect(Math.abs(result.angularAccelerationVector.z)).toBeGreaterThan(0);
    expect(touchdown({ velocity: { x: 0, y: -30, z: 0 } }).toppled).toBe(true);
  });
  it('adds bounded soil anchor resistance only after settling', () => {
    const free = touchdown({ velocity: { x: 0.1, y: 0, z: 0 } });
    const anchored = touchdown({ velocity: { x: 0.1, y: 0, z: 0 }, anchored: true });
    expect(anchored.frictionForce - free.frictionForce).toBeCloseTo(
      LANDING_CONTACT_LIMITS.anchorShearForce * LANDING_FEET.length
    );
    expect(touchdown({ anchored: true }).frictionForce).toBe(touchdown().frictionForce);
    expect(touchdown({ velocity: { x: NaN, y: 0, z: 0 } }).toppled).toBe(true);
  });
});

describe('safe landing sites and pad ownership', () => {
  it.each([0, Math.PI / 2, Math.PI, Math.PI * 1.5])(
    'checks the ramp edges, full exit and supporting ground at yaw %s',
    (yaw) => {
      const contacts = contact();
      const candidate = { position: contacts.position, yaw, contacts, distance: 0 };
      const request = { waypoint: { x: 0, z: 0 }, height: flat, obstacles: [] };
      const along = (x: number, z: number) => x * Math.sin(yaw) + z * Math.cos(yaw);
      const side = (x: number, z: number) => x * Math.cos(yaw) - z * Math.sin(yaw);
      const survey = (height: (x: number, z: number) => number | null) =>
        landingApproachClear(candidate, { ...request, height });
      expect(survey((x, z) => 20 - along(x, z) * 0.06 + side(x, z) * 0.03)).toBe('ready');
      expect(survey((x, z) => (Math.abs(along(x, z) - 5.3) < 0.13 ? 19 : 20))).toBe('approach');
      expect(survey((x, z) => (along(x, z) > 8.8 ? null : 20))).toBe('unloaded');
      expect(survey((x, z) => (along(x, z) > 9.1 ? 19 : 20))).toBe('approach');
      expect(survey((x, z) => (along(x, z) > 5 && side(x, z) < -0.5 ? 19 : 20))).toBe(
        'approach'
      );
      expect(survey((x, z) => 20 - Math.max(0, along(x, z) - 4.9) * 0.4)).toBe('approach');
      expect(
        landingApproachClear(candidate, {
          ...request,
          submerged: (x, z) => along(x, z) > 8.8 && side(x, z) > 0.5,
        })
      ).toBe('water');
      expect(
        landingApproachClear(candidate, {
          ...request,
          support: (p) => along(p.x, p.z) < 8.7,
        })
      ).toBe('approach');
    }
  );
  it('keeps the waypoint unchanged and accepts its center when safe', () => {
    const waypoint = { x: 12, z: 20 };
    const result = resolveLandingSite({ waypoint, height: flat, obstacles: [] });
    expect(result.selected?.position).toEqual({ x: 12, y: 20.16, z: 20 });
    expect(result.selected?.distance).toBe(0);
    expect(waypoint).toEqual({ x: 12, z: 20 });
  });
  it('prefers the nearby free pad and excludes only the chosen pad obstacle', () => {
    const pads = [
      { id: 'busy', x: 1, y: 20.3, z: 0, available: false },
      { id: 'free', x: 30, y: 20.3, z: 0, available: true },
    ];
    const result = resolveLandingSite({
      waypoint: { x: 0, z: 0 },
      height: flat,
      pads,
      obstacles: [{ id: 'free', x: 30, z: 0, radius: 4, top: 21.1, bottom: 20 }],
    });
    expect(result.selected?.padId).toBe('free');
    expect(result.selected?.contacts.legs.every((f) => f.embed === 0)).toBe(true);
    const obstructed = resolveLandingSite({
      waypoint: { x: 30, z: 0 },
      height: flat,
      pads,
      searchRadius: 0,
      obstacles: [{ id: 'other', x: 30, z: 0, radius: 2 }],
    });
    expect(obstructed.selected).toBeNull();
    expect(obstructed.rejected.obstacle).toBeGreaterThan(0);
  });
  it('exempts the chosen deck but never its wreck, preferring another clear pad over terrain', () => {
    const pad = { id: 'deck', x: 0, y: 20.3, z: 0, available: true };
    const next = { ...pad, id: 'clear', x: 34 };
    const request = {
      waypoint: { x: 0, z: 0 },
      height: flat,
      obstacles: [
        { ...pad, radius: 4 },
        { ...next, radius: 4 },
        { x: 0, z: 0, radius: 6.1 },
      ],
    };
    const diverted = resolveLandingSite({ ...request, pads: [pad] });
    expect(diverted.rejected.obstacle).toBeGreaterThanOrEqual(4);
    expect(diverted.selected?.padId).toBeUndefined();
    expect(diverted.selected?.distance).toBeCloseTo(8);
    expect(diverted.selected?.contacts.safe).toBe(true);
    expect(resolveLandingSite({ ...request, pads: [pad, next] }).selected?.padId).toBe('clear');
  });
  it('does not ignore anonymous obstacles and diverts to the nearest search ring', () => {
    const result = resolveLandingSite({
      waypoint: { x: 0, z: 0 },
      height: flat,
      obstacles: [{ x: 0, z: 0, radius: 2 }],
      searchRadius: 24,
    });
    expect(result.selected).not.toBeNull();
    expect(result.selected!.distance).toBeCloseTo(8);
    expect(result.selected!.position.x).not.toBe(0);
  });
  it('rejects an unsafe stair exit, water, failed targets and unknown terrain within bounded work', () => {
    const base = { waypoint: { x: 0, z: 0 }, obstacles: [], searchRadius: 0 };
    const unknown = resolveLandingSite({ ...base, height: () => null });
    expect(unknown.selected).toBeNull();
    expect(unknown.sampled).toBe(4);
    expect(
      resolveLandingSite({ ...base, height: flat, submerged: () => true }).selected
    ).toBeNull();
    expect(
      resolveLandingSite({ ...base, height: flat, rejected: [{ x: 0, z: 0 }] }).selected
    ).toBeNull();
    expect(
      resolveLandingSite({ ...base, height: (x, z) => (Math.hypot(x, z) > 4.5 ? 25 : 20) }).selected
    ).toBeNull();
  });
  it('uses Spatial at a seam and distinguishes configured services from actual occupancy', () => {
    const pads = landingPadsInFrame(
      [
        {
          id: 'pad',
          blueprintId: 'landing_pad_01',
          position: { x: 0, y: 20, z: 0 },
          globalPosition: { x: 2, y: 20, z: 4000 },
        },
      ],
      { x: 18430, z: 4000, chart: 'raster' }
    );
    expect(pads[0].x).toBe(4);
    expect(pads[0].y).toBe(20.3);
    for (const activity of [
      { flight: { enabled: true, elapsed: 1 } },
      { incoming: true },
      { flight: { waiting: 1 } },
      { trade: { phase: 'flying' } },
      { trade: { escrow: {} } },
      { occupied: true },
    ])
      expect(landingPadOccupied(activity)).toBe(true);
    expect(
      landingPadOccupied({
        flight: { enabled: true, elapsed: 0, waiting: 0 },
        trade: { enabled: true, phase: 'waiting' },
      })
    ).toBe(false);
    expect(landingPadOccupied({ trade: { enabled: false, phase: 'complete' } })).toBe(false);
  });
  it('expires and bounds independent leases, revalidating changed occupancy', () => {
    const reservations = new LandingPadReservations(1, 100),
      pad = { id: 'one', x: 0, y: 20.3, z: 0, available: true };
    expect(reservations.acquire(pad, 'first', 0)).not.toBeNull();
    expect(reservations.acquire(pad, 'second', 1)).toBeNull();
    expect(reservations.acquire({ ...pad, id: 'two' }, 'second', 1)).toBeNull();
    expect(reservations.acquire({ ...pad, available: false }, 'first', 2)).toBeNull();
    expect(reservations.acquire(pad, 'second', 101)).not.toBeNull();
    reservations.release('first');
    expect(reservations.snapshot(102)).toHaveLength(1);
    reservations.release('second');
    expect(reservations.snapshot(102)).toHaveLength(0);
  });
});

it('produces signed overturn acceleration for a fast lateral touchdown', () => {
  const result = touchdown({ velocity: { x: 20, y: -0.1, z: 0 } });
  expect(result.toppled).toBe(true);
  expect(result.angularAccelerationVector.z).toBeLessThan(0);
  expect(result.torque.x).toBeCloseTo(0);
});
it('caps landing search work when no certified surface exists', () => {
  const result = resolveLandingSite({
    waypoint: { x: 0, z: 0 },
    height: () => null,
    obstacles: [],
    maxCandidates: 17,
    searchRadius: 128,
    searchStep: 4,
  });
  expect(result.selected).toBeNull();
  expect(result.sampled).toBe(17);
  expect(result.rejected['search-budget']).toBe(1);
});
