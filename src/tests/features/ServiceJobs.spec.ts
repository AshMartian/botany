import { expect, it } from 'vitest';
import {
  advanceRoverService,
  conditionFactor,
  wear,
  type ServiceVehicle,
} from '@/models/machines/ServiceJobs';
import type { HaulContext } from '@/models/machines/HaulJob';
const pad = { id: 'pad', position: { x: 20, y: 0, z: 0 }, radius: 3.2, stock: {}, enabled: true };
const context: HaulContext = {
  home: { x: 0, y: 0, z: 0 },
  itemId: 'iron',
  environment: { sample: () => 0, obstacles: [{ id: 'pad', x: 20, z: 0, radius: 3.2 }] },
};
it('physically returns and charges while retaining cargo and saved progress', () => {
  let u: ServiceVehicle = { energyWh: 3, cargo: { itemId: 'iron', quantity: 4, remaining: 0 } };
  for (let i = 0; i < 10; i++) advanceRoverService(u, context, [pad], { pad: (5 * 1000) / 3600 });
  expect(u.motion!.position.x).toBeGreaterThan(0);
  expect(u.motion!.position.x).toBeLessThan(15);
  u = JSON.parse(JSON.stringify(u));
  for (let i = 0; i < 220 && u.service; i++)
    advanceRoverService(u, context, [pad], { pad: (5 * 1000) / 3600 });
  expect(u.energyWh).toBeCloseTo(200);
  expect(u.service).toBeUndefined();
  expect(u.cargo?.quantity).toBe(4);
  expect(u.motion?.phase).toBe('to-destination');
});
it('shares one charging power budget and cannot charge through a power outage', () => {
  const make = (): ServiceVehicle => ({
    energyWh: 0,
    service: { padId: 'pad', phase: 'charging' },
    motion: {
      version: 1,
      position: { x: 14.6, y: 0, z: 0 },
      heading: 0,
      odometer: 0,
      path: [],
      waypoint: 0,
      phase: 'to-source',
      dockSeconds: 2,
    },
  });
  const a = make(),
    b = make(),
    budget = { pad: (5 * 1000) / 3600 };
  advanceRoverService(a, context, [pad], budget);
  advanceRoverService(b, context, [pad], budget);
  expect(a.energyWh! + b.energyWh!).toBeCloseTo((5 * 1000) / 3600);
  const before = a.energyWh;
  advanceRoverService(a, context, [{ ...pad, enabled: false }], { pad: 0 });
  expect(a.energyWh).toBe(before);
});
it('wear never hard-fails a productive machine', () => {
  const u = { condition: 1 };
  wear(u, 100);
  expect(u.condition).toBe(0);
  expect(conditionFactor(u.condition)).toBe(0.75);
  expect(conditionFactor(25)).toBe(1);
});
