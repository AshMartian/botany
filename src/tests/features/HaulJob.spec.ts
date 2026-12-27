import { expect, it } from 'vitest';
import { advanceHaulJob, type HaulVehicle, type HaulContext } from '@/models/machines/HaulJob';
import { ROVER_DRIVE } from '@/models/machines/GroundNavigation';
const port = (id: string, x: number) => ({
  id,
  position: { x, y: 0, z: 0 },
  dock: { x, z: 0, radius: 2 },
  capacity: 32,
  stock: {} as Record<string, number>,
});
function rig() {
  const source = port('source', 15),
    destination = port('destination', 35);
  source.stock.iron = 8;
  const vehicle: HaulVehicle = {};
  const context: HaulContext = {
    home: { x: 0, y: 0, z: 0 },
    source,
    destination,
    itemId: 'iron',
    environment: {
      sample: () => 0,
      obstacles: [
        { id: 'source', x: 15, z: 0, radius: 2 },
        { id: 'destination', x: 35, z: 0, radius: 2 },
      ],
    },
  };
  return { vehicle, context, source, destination };
}
it('must physically reach the pickup and delivery docks before transferring real cargo', () => {
  const { vehicle, context, source, destination } = rig();
  let delivered = 0;
  delivered += advanceHaulJob(vehicle, context, 1);
  expect(vehicle.motion?.position.x).toBe(0);
  expect(vehicle.motion?.driveState).toBe('turning');
  expect(Math.abs(vehicle.motion!.heading)).toBeLessThanOrEqual(ROVER_DRIVE.maxAngularSpeed);
  expect(vehicle.motion!.position.x).toBeLessThanOrEqual(ROVER_DRIVE.speed);
  expect(vehicle.cargo).toBeUndefined();
  expect(source.stock.iron).toBe(8);
  for (let tick = 0; tick < 120; tick++) delivered += advanceHaulJob(vehicle, context, 1);
  expect(delivered).toBe(8);
  expect(destination.stock.iron).toBe(8);
  expect(source.stock.iron).toBe(0);
});
it('preserves cargo and position through power pause, reload, and unloaded terrain', () => {
  let { vehicle, context, source, destination } = rig();
  for (let tick = 0; tick < 30 && !vehicle.cargo; tick++) advanceHaulJob(vehicle, context, 1);
  expect(vehicle.cargo?.quantity).toBe(4);
  vehicle = JSON.parse(JSON.stringify(vehicle));
  const before = { ...vehicle.motion!.position };
  for (let tick = 0; tick < 100; tick++) advanceHaulJob(vehicle, context, 0);
  expect(vehicle.motion!.position).toEqual(before);
  expect(destination.stock.iron ?? 0).toBe(0);
  for (let tick = 0; tick < 100; tick++)
    advanceHaulJob(
      vehicle,
      { ...context, environment: { ...context.environment, sample: () => null } },
      1
    );
  expect(vehicle.motion!.position).toEqual(before);
  expect(vehicle.cargo?.quantity).toBe(4);
  for (let tick = 0; tick < 100; tick++) advanceHaulJob(vehicle, context, 1);
  expect(destination.stock.iron).toBe(8);
  expect(source.stock.iron).toBe(0);
});
it('keeps a legacy timed load onboard until its newly initialized vehicle drives to delivery', () => {
  const { vehicle, context, destination } = rig();
  vehicle.cargo = { itemId: 'iron', quantity: 4, remaining: 0 };
  advanceHaulJob(vehicle, context, 1);
  expect(destination.stock.iron ?? 0).toBe(0);
  expect(vehicle.cargo?.quantity).toBe(4);
  for (let i = 0; i < 50; i++) advanceHaulJob(vehicle, { ...context, source: undefined }, 1);
  expect(destination.stock.iron).toBe(4);
});
it('holds cargo at a full dock until there is room for the complete load', () => {
  const { vehicle, context, destination } = rig();
  for (let i = 0; i < 30 && !vehicle.cargo; i++) advanceHaulJob(vehicle, context, 1);
  destination.stock.iron = 32;
  for (let i = 0; i < 50; i++) advanceHaulJob(vehicle, context, 1);
  expect(vehicle.cargo?.quantity).toBe(4);
  expect(destination.stock.iron).toBe(32);
  destination.stock.iron = 0;
  expect(advanceHaulJob(vehicle, context, 1)).toBe(4);
});

it('replans around a structure built across an active delivery route without losing cargo', () => {
  const { vehicle, context, source, destination } = rig();
  for (let i = 0; i < 30 && !vehicle.cargo; i++) advanceHaulJob(vehicle, context, 1);
  advanceHaulJob(vehicle, context, 1);
  const obstacle = { id: 'new-base', x: 24, z: 0, radius: 2 };
  context.environment = {
    ...context.environment,
    obstacles: [...context.environment.obstacles, obstacle],
  };
  let detoured = false;
  for (let i = 0; i < 100; i++) {
    advanceHaulJob(vehicle, context, 1);
    detoured ||= Math.abs(vehicle.motion!.position.z) > 3;
  }
  expect(detoured).toBe(true);
  expect(destination.stock.iron).toBe(8);
  expect(source.stock.iron).toBe(0);
  expect(vehicle.cargo).toBeUndefined();
});

it('keeps the deployed heading until a powered route moves the vehicle', () => {
  const { vehicle, context } = rig();
  advanceHaulJob(vehicle, { ...context, heading: Math.PI / 2 }, 0);
  expect(vehicle.motion?.heading).toBeCloseTo(Math.PI / 2);
  expect(vehicle.motion?.odometer).toBe(0);
});
