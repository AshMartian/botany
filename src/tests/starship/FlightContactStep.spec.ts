import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import { applyFlightContact, physicalLandingContacts } from '@/models/starship/FlightContactStep';
import { assessLandingContacts, LANDING_CONTACT_LIMITS } from '@/models/starship/LandingContacts';
import { flightAttitudeQuaternion } from '@/models/starship/FlightAttitude';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import type { FlightEnvironment } from '@/models/starship/PlanetFlight';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';

const zero = { x: 0, y: 0, z: 0 };
const environment = (k = 1): FlightEnvironment => ({
  planet: COMPRESSED_MARS,
  vehicle: PIONEER_VEHICLE,
  metresPerSceneUnit: k,
  anchor: { x: 0, y: 100 * k, z: 0 },
  frameRadius: COMPRESSED_MARS.radius + 100 * k,
});
const flat = () => assessLandingContacts({ x: 0, z: 0, height: () => 100 });
const source = (k = 1): RocketFlightState => ({
  position: { x: 0, y: flat().position.y * k, z: 0 },
  velocity: { x: 0, y: -0.1, z: 0 },
  pitch: 0,
  yaw: 0,
  roll: 0,
  fuel: 1,
  throttle: 0.17,
  angularVelocity: { x: 0.12, y: 0.05, z: 0.02 },
});
describe('physical flight contact integration', () => {
  it('accepts structural vectors with accessor coordinates from the live scene', () => {
    const result = applyFlightContact(source(), environment(), flat(), {
      dt: 0.1,
      spin: new Vector3(0, 0, 0),
      gravity: 3.71,
    });
    expect(result.complete).toBe(true);
    expect(result.touching).toBe(true);
    expect(result.response).not.toBeNull();
    expect(result.spin).toEqual({ x: expect.any(Number), y: 0, z: expect.any(Number) });
  });
  it('keeps force and anchor capacities in N at both scene scales', () => {
    const reactions = [1, 10.226538585904].map((k) => {
      const s = source(k);
      s.velocity.y = -20;
      const r = applyFlightContact(s, environment(k), flat(), {
        dt: 0.1,
        spin: zero,
        gravity: 3.71,
      });
      expect(r.complete).toBe(true);
      expect(r.touching).toBe(true);
      expect(r.impact).toBe(true);
      expect(
        r.response!.normalForces.every((leg) => leg.force <= LANDING_CONTACT_LIMITS.maxLegForce)
      ).toBe(true);
      expect(r.state.velocity.y).toBeLessThan(0); // finite reaction, not a velocity reset
      return r.response!.normalForces.map((leg) => leg.force);
    });
    reactions[0].forEach((force, i) => expect(reactions[1][i]).toBeCloseTo(force, 6));
    const anchored = [1, 10.226538585904].map(
      (k) =>
        applyFlightContact(source(k), environment(k), flat(), {
          dt: 0.025,
          spin: zero,
          gravity: 3.71,
          anchored: true,
        }).response!
    );
    expect(anchored[1].frictionForce).toBeCloseTo(anchored[0].frictionForce, 6);
  });

  it('settles on a certified four-degree slope without resetting attitude, controls or pilot rates', () => {
    const contacts = assessLandingContacts({
      x: 0,
      z: 0,
      height: (x) => 100 + x * Math.tan((4 * Math.PI) / 180),
    });
    expect(contacts.safe).toBe(true);
    for (const k of [1, 10.226538585904]) {
      let s = {
        ...source(k),
        position: { x: 0, y: contacts.position.y * k, z: 0 },
        pitch: 0.08,
        yaw: 0.4,
        roll: 0.01,
        angularVelocity: { x: 0.012, y: 0.005, z: 0.002 },
      };
      let spin = { ...zero };
      let result = applyFlightContact(s, environment(k), contacts, {
        dt: 0.025,
        spin,
        gravity: 3.71,
      });
      for (let i = 0; i < 40; i++) {
        const falling = {
          ...result.state,
          position: { ...result.state.position },
          velocity: { ...result.state.velocity },
        };
        falling.velocity.y -= 3.71 * 0.025;
        falling.position.y += falling.velocity.y * 0.025;
        result = applyFlightContact(falling, environment(k), contacts, {
          dt: 0.025,
          spin: result.spin,
          gravity: 3.71,
          anchored: i > 10,
        });
      }
      expect(result.settled).toBe(true);
      expect(result.impact).toBe(false);
      expect(result.state.position.y).toBeCloseTo(contacts.position.y * k, 8);
      expect(result.state.pitch).toBeCloseTo(0.08, 8);
      expect(result.state.roll).toBeCloseTo(0.01, 8);
      expect(result.state.angularVelocity).toEqual(s.angularVelocity);
      expect(result.state.fuel).toBe(1);
      expect(result.state.throttle).toBe(0.17);
    }
  });

  it('does not settle a stopped but physically yawing body', () => {
    const s = { ...source(), angularVelocity: { x: 0, y: 0.2, z: 0 } };
    const result = applyFlightContact(s, environment(), flat(), {
      dt: 0.1,
      spin: zero,
      gravity: 3.71,
    });
    expect(result.touching).toBe(true);
    expect(result.state.velocity).toEqual(zero);
    expect(result.response!.stable).toBe(true);
    expect(result.settled).toBe(false);
    expect(result.state.angularVelocity).toEqual(s.angularVelocity);
  });

  it('allows settlement when vertical yaw and axial roll cancel in the actual world spin', () => {
    const s = { ...source(), pitch: 0, angularVelocity: { x: 0, y: 0.7, z: -0.7 } };
    const result = applyFlightContact(s, environment(), flat(), {
      dt: 0.1,
      spin: zero,
      gravity: 3.71,
    });
    expect(result.touching).toBe(true);
    expect(result.response!.stable).toBe(true);
    expect(result.settled).toBe(true);
    expect(result.state.angularVelocity).toEqual(s.angularVelocity);
  });

  it('leaves elevated partial-foot coverage untouched instead of treating empty assessment Y as ground', () => {
    const contacts = assessLandingContacts({ x: 0, z: 0, height: (x) => (x > 2 ? null : 200) });
    expect(contacts.reason).toBe('unloaded');
    const s = source(10.226538585904),
      before = JSON.stringify(s);
    const result = applyFlightContact(s, environment(10.226538585904), contacts, {
      dt: 0.1,
      spin: zero,
    });
    expect(result).toMatchObject({
      complete: false,
      touching: false,
      settled: false,
      impact: false,
      response: null,
    });
    expect(result.state).toEqual(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(result.state.position.y).toBeGreaterThan(1000);
  });

  it('turns an excessive lateral touchdown into continuing overturn motion with finite friction', () => {
    const s = source();
    s.velocity = { x: 80, y: -0.4, z: 12 };
    s.pitch = 0.6;
    const before = JSON.stringify(s),
      initialNose = Vector3.Up().applyRotationQuaternion(flightAttitudeQuaternion(s));
    const first = applyFlightContact(s, environment(), flat(), {
      dt: 0.1,
      spin: zero,
      gravity: 3.71,
    });
    const nextNose = Vector3.Up().applyRotationQuaternion(flightAttitudeQuaternion(first.state));
    expect(first.impact).toBe(true);
    expect(first.settled).toBe(false);
    expect(first.response!.overturnTorque).toBeGreaterThan(0);
    expect(Math.hypot(first.spin.x, first.spin.z)).toBeGreaterThan(0);
    expect(Vector3.Distance(initialNose, nextNose)).toBeGreaterThan(0.001);
    expect(first.state.velocity.x).toBeGreaterThan(0);
    expect(first.state.velocity.x).toBeLessThan(s.velocity.x);
    const second = applyFlightContact(first.state, environment(), flat(), {
      dt: 0.1,
      spin: first.spin,
      gravity: 3.71,
    });
    expect(second.impact).toBe(true);
    expect(second.state).not.toEqual(first.state);
    expect(second.state.angularVelocity).toEqual(s.angularVelocity);
    expect(
      [
        second.state.pitch,
        second.state.yaw,
        second.state.roll,
        ...Object.values(second.spin),
      ].every(Number.isFinite)
    ).toBe(true);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('converts every geometric length while retaining gradients and never mutates contact samples', () => {
    const contacts = flat(),
      before = JSON.stringify(contacts),
      converted = physicalLandingContacts(contacts, 10);
    expect(converted.position.y).toBeCloseTo(contacts.position.y * 10);
    expect(converted.legs[0].attachmentY).toBeCloseTo(contacts.legs[0].attachmentY * 10);
    expect(converted.legs[0].embed).toBeCloseTo(contacts.legs[0].embed * 10);
    expect(converted.supportMargin).toBeCloseTo(contacts.supportMargin * 10);
    expect(converted.plane.dx).toBe(contacts.plane.dx);
    expect(JSON.stringify(contacts)).toBe(before);
    const s = { ...source(), position: { x: 0, y: 130, z: 0 } };
    expect(applyFlightContact(s, environment(), contacts, { dt: 0.1, spin: zero })).toMatchObject({
      complete: true,
      touching: false,
      response: null,
    });
  });
});
