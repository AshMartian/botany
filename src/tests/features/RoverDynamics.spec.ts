import { describe, expect, it } from 'vitest';
import { ROVER_DRIVE, type GroundEnvironment } from '@/models/machines/GroundNavigation';
import {
  advanceGroundMotion,
  brakeGroundMotion,
  headingDelta,
  validGroundMotionDynamics,
  type GroundMotion,
} from '@/models/machines/HaulJob';
import { advanceRoverVisual, createRoverVisual } from '@/services/RoverVisualMotion';
import { advanceRoverService, type ServiceVehicle } from '@/models/machines/ServiceJobs';

const environment: GroundEnvironment = { obstacles: [], sample: () => 0 };
const point = (x: number, z: number) => ({ x, y: 0, z });
const truck = (): GroundMotion => ({
  position: point(0, 0),
  heading: 0,
  odometer: 0,
  path: [point(0, -30)],
  waypoint: 0,
});
function physical(motion: GroundMotion) {
  expect(validGroundMotionDynamics(motion)).toBe(true);
  const points = motion.stepTrace?.points ?? [];
  expect(points.length).toBeLessThanOrEqual(21);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      dt = b.time - a.time;
    expect(b.speed - a.speed).toBeLessThanOrEqual(ROVER_DRIVE.acceleration * dt + 1e-7);
    expect(a.speed - b.speed).toBeLessThanOrEqual(ROVER_DRIVE.braking * dt + 1e-7);
    expect(Math.abs(b.angularVelocity - a.angularVelocity)).toBeLessThanOrEqual(
      ROVER_DRIVE.angularAcceleration * dt + 1e-7
    );
    expect(Math.abs(headingDelta(a.heading, b.heading))).toBeLessThanOrEqual(
      ROVER_DRIVE.maxAngularSpeed * dt + 1e-7
    );
    expect(b.odometer - a.odometer).toBeCloseTo(
      Math.hypot(b.position.x - a.position.x, b.position.z - a.position.z),
      6
    );
    expect(b.turnOdometer - a.turnOdometer).toBeCloseTo(
      Math.abs(b.heading - a.heading) * ROVER_DRIVE.trackHalfWidth,
      6
    );
    if (Math.abs(b.heading - a.heading) > 1e-8) expect(b.odometer - a.odometer).toBeCloseTo(0, 8);
  }
}
describe('Terr-D physical drive authority', () => {
  it('brakes before a near-180 reversal, pivots without center travel, then accelerates back', () => {
    const motion = truck();
    for (let i = 0; i < 4; i++) {
      advanceGroundMotion(motion, 1, environment);
      physical(motion);
    }
    expect(motion.speed).toBeCloseTo(2);
    const before = motion.position.z;
    motion.path = [point(0.001, 20)];
    motion.waypoint = 0;
    advanceGroundMotion(motion, 1, environment);
    physical(motion);
    expect(motion.driveState).toBe('braking');
    expect(motion.heading).toBe(0);
    expect(motion.position.z).toBeLessThan(before);
    let pivot = false;
    for (let i = 0; i < 20 && motion.waypoint < motion.path.length; i++) {
      advanceGroundMotion(motion, 1, environment);
      physical(motion);
      if (motion.driveState === 'turning' && motion.speed === 0) pivot = true;
    }
    expect(pivot).toBe(true);
    expect(motion.turnOdometer).toBeGreaterThan(2.9);
    expect(motion.position.z).toBeCloseTo(20, 6);
    expect(motion.speed).toBe(0);
  });
  it('continues the same saved mid-turn state and rejects corrupt traces', () => {
    const motion = truck();
    motion.path = [point(0, 20)];
    advanceGroundMotion(motion, 1, environment);
    physical(motion);
    const restored: GroundMotion = JSON.parse(JSON.stringify(motion));
    const visual = createRoverVisual(restored);
    advanceRoverVisual(visual, restored, 0.016);
    expect(visual.world).toEqual(restored.position);
    expect(visual.heading).toBe(restored.heading);
    expect(visual.segments).toHaveLength(0);
    for (let i = 0; i < 3; i++) {
      advanceGroundMotion(motion, 1, environment);
      advanceGroundMotion(restored, 1, environment);
      expect(restored).toEqual(motion);
      physical(restored);
    }
    const bad = JSON.parse(JSON.stringify(restored));
    bad.stepTrace.points[1].time = 0;
    expect(validGroundMotionDynamics(bad)).toBe(false);
    bad.stepTrace.points[1].time = NaN;
    expect(validGroundMotionDynamics(bad)).toBe(false);
    bad.stepTrace.points = Array(22).fill(bad.stepTrace.points[0]);
    expect(validGroundMotionDynamics(bad)).toBe(false);
  });
  it('sweeps braking on pause, then keeps stopped saved state stable', () => {
    const motion = truck();
    for (let i = 0; i < 3; i++) advanceGroundMotion(motion, 1, environment);
    const start = motion.odometer;
    brakeGroundMotion(motion, 1, environment);
    physical(motion);
    expect(motion.odometer).toBeGreaterThan(start);
    expect(motion.speed).toBeCloseTo(0.5);
    brakeGroundMotion(motion, 1, environment);
    physical(motion);
    expect(motion.speed).toBe(0);
    brakeGroundMotion(motion, 1, environment);
    const saved = JSON.stringify(motion);
    for (let i = 0; i < 100; i++) brakeGroundMotion(motion, 1, environment);
    expect(JSON.stringify(motion)).toBe(saved);
  });
  it('replays acceleration and pivot traces with bounded render rates down to 1Hz', () => {
    for (const dt of [1 / 60, 0.1, 0.25, 1]) {
      const motion = truck();
      motion.path = [point(0, 12)];
      const visual = createRoverVisual(motion);
      let yaw = visual.heading,
        speed = 0,
        turn = visual.turnOdometer;
      for (let tick = 0; tick < 14; tick++) {
        advanceGroundMotion(motion, 1, environment);
        physical(motion);
        for (let frame = 0; frame < Math.round(1 / dt); frame++) {
          advanceRoverVisual(visual, motion, dt);
          expect(Math.abs(visual.heading - yaw)).toBeLessThanOrEqual(
            ROVER_DRIVE.maxAngularSpeed * dt + 1e-6
          );
          expect(visual.speed - speed).toBeLessThanOrEqual(ROVER_DRIVE.acceleration * dt + 1e-6);
          expect(speed - visual.speed).toBeLessThanOrEqual(ROVER_DRIVE.braking * dt + 1e-6);
          expect(visual.turnOdometer).toBeGreaterThanOrEqual(turn - 1e-8);
          expect(visual.resyncCount).toBe(0);
          yaw = visual.heading;
          speed = visual.speed;
          turn = visual.turnOdometer;
        }
        expect(visual.world.x).toBeCloseTo(motion.position.x, 6);
        expect(visual.world.z).toBeCloseTo(motion.position.z, 6);
        expect(visual.heading).toBeCloseTo(motion.heading, 6);
      }
    }
  });
  it('projects every trace pose into and out of the native metric chart', () => {
    const local = truck(),
      global = truck();
    const frame = {
      id: 'polar-test',
      project: (p: { x: number; z: number }) => ({ x: (p.x - 1000) * 10, z: (p.z - 2000) * 10 }),
      unproject: (p: { x: number; z: number }) => ({ x: p.x / 10 + 1000, z: p.z / 10 + 2000 }),
    };
    global.position = { ...frame.unproject(global.position), y: 0 };
    global.path = global.path.map((p) => ({ ...frame.unproject(p), y: 0 }));
    for (let i = 0; i < 5; i++) {
      advanceGroundMotion(local, 1, environment);
      advanceGroundMotion(global, 1, { ...environment, frame });
      expect(frame.project(global.position).z).toBeCloseTo(local.position.z, 8);
      expect(global.heading).toBe(local.heading);
      expect(global.odometer).toBeCloseTo(local.odometer, 8);
      expect(validGroundMotionDynamics(global)).toBe(true);
      for (let j = 0; j < local.stepTrace!.points.length; j++) {
        const point = global.stepTrace!.points[j];
        expect(frame.project(point.position).z).toBeCloseTo(
          local.stepTrace!.points[j].position.z,
          8
        );
        expect(point.position.x).toBeGreaterThan(999);
      }
    }
  });
  it('preserves cargo and charges real pivot wheel work during a service trip', () => {
    const unit: ServiceVehicle = {
      energyWh: 40,
      cargo: { itemId: 'iron_ore', quantity: 4, remaining: 0 },
    };
    const context = { home: point(0, 0), heading: 0, environment };
    const pad = { id: 'charger', position: point(0, 16), radius: 2, stock: {}, enabled: true };
    let turn = 0;
    for (let i = 0; i < 40 && unit.service?.phase !== 'charging'; i++) {
      const energy = unit.energyWh!,
        before = (unit.motion?.odometer ?? 0) + (unit.motion?.turnOdometer ?? 0);
      advanceRoverService(unit, context, [pad], { charger: 5 });
      const after = (unit.motion?.odometer ?? 0) + (unit.motion?.turnOdometer ?? 0);
      expect(energy - unit.energyWh!).toBeCloseTo(
        ((after - before) * 2000) / (3600 * ROVER_DRIVE.speed),
        8
      );
      turn = unit.motion?.turnOdometer ?? 0;
      expect(unit.cargo?.quantity).toBe(4);
    }
    expect(turn).toBeGreaterThan(0);
    expect(unit.service?.phase).toBe('charging');
    expect(unit.motion?.speed).toBe(0);
  });
});
