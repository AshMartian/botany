import { assert, expect, it } from 'vitest';
import { NullEngine, Quaternion, Scene, Vector3 } from '@babylonjs/core';
import { AutomationRegistry, type AutomationConveyorPort } from '@/models/machines/AutomationSDK';
import { StorageAutomation } from '@/models/machines/MachineAutomation';
import {
  newProduction,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import { quoteLine, validLine, type SiteLine } from '@/models/building/SitePlan';
import {
  conveyorAnchors,
  conveyorLayouts,
  conveyorPath,
  conveyorPorts,
  projectConveyor,
  resolveConveyorPort,
  conveyorSupports,
} from '@/models/building/ConveyorGeometry';
import { obstacles } from '@/services/DistrictObstacles';
import { conveyor } from '@/services/ConveyorMesh';
import { ConstructionView } from '@/services/ConstructionView';

const site = (id: string, x: number, z = 0, y = 0) => ({
  id,
  position: { x, y, z },
  blueprintId: 'storage_depot_01',
  rotation: Quaternion.Identity(),
  placedByPlayerId: 'test',
});
const belt: SiteLine = {
  id: 'raised',
  kind: 'belt',
  from: 'a',
  to: 'b',
  fromPort: 'buffer',
  toPort: 'buffer',
  bends: [
    { x: 6, y: 3, z: 0 },
    { x: 10, y: 3, z: 0 },
  ],
  item: 'iron',
  reserve: 0,
  fast: false,
  paused: false,
  progress: 1,
  sections: 3,
};
const a = site('a', 0),
  b = site('b', 16);
const flat = { ground: () => 0 };

it('keeps legacy surveys horizontal and persists relative deck heights and paid credit', () => {
  const old = {
    ...belt,
    bends: [{ x: 8, z: 0 }],
    fromPort: undefined,
    toPort: undefined,
    sections: 2,
  };
  const state = newProduction();
  state.lines = [belt, { ...old, id: 'old' }];
  const loaded = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(loaded.lines).toEqual(state.lines);
  expect(quoteLine(old, [a, site('b', 16, 0, 8)], [])).toMatchObject({
    length: 16,
    sections: 2,
    issue: '',
  });
  expect(quoteLine(belt, [a, b], [old], old.id, flat)).toMatchObject({
    sections: 3,
    cost: { Iron: 1, Wire: 1 },
    issue: '',
  });
  expect(quoteLine(old, [a, b], [belt], belt.id)).toMatchObject({
    sections: 3,
    cost: {},
    issue: '',
  });
  expect(validLine({ ...belt, bends: [{ x: 1, z: 2, y: NaN }] }, ['iron'])).toBe(false);
  expect(validLine({ ...belt, fromPort: '' }, ['iron'])).toBe(false);
  expect(validLine({ ...belt, kind: 'wire' }, ['iron'])).toBe(false);
});
it('resolves rotated floor ports by ID and direction, independent of engine origin', () => {
  class Tower extends StorageAutomation {
    conveyorPorts(): AutomationConveyorPort[] {
      return [
        { id: 'lower', label: 'Ground floor', direction: 'in', offset: { x: 0, y: 0.29, z: 0 } },
        { id: 'upper', label: 'Roof', direction: 'out', offset: { x: 0, y: 3.29, z: 2 } },
      ];
    }
  }
  const tower: ProductionSite = {
    ...a,
    blueprintId: 'test-tower',
    rotation: Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0),
    globalPosition: { x: 400, y: 8, z: 300 },
  };
  AutomationRegistry.register(tower.blueprintId, new Tower());
  try {
    expect(conveyorPorts(tower, true).map((p) => p.id)).toEqual(['upper']);
    expect(resolveConveyorPort(tower, false, 'upper')).toBeUndefined();
    expect(resolveConveyorPort(tower, true, 'upper')?.position.x).toBeCloseTo(2);
    const draft = { ...belt, fromPort: 'upper', bends: [{ x: 6, y: -1, z: 0 }] };
    const to = { ...b, globalPosition: { x: 416, y: 8, z: 300 } };
    const context = { origin: { x: 398, z: 310 }, ground: () => 8 };
    const points = conveyorAnchors(draft, tower, to, context);
    expect(points[1]).toMatchObject({ x: 10, z: -10 });
    expect(points[1].y).toBeCloseTo(10.29);
    expect(quoteLine(draft, [tower, to], [], '', context).issue).toBe('');
    expect(quoteLine({ ...draft, fromPort: 'lower' }, [tower, to], [], '', context).issue).toMatch(
      /port/i
    );
    const shifted = conveyorAnchors(draft, tower, to, { ...context, origin: { x: 410, z: 310 } });
    expect(shifted[1]).toEqual({ ...points[1], x: -2 });
  } finally {
    AutomationRegistry.unregister(tower.blueprintId);
  }
});
it('interpolates height over a rounded corner, projects onto the visible deck and rejects steep or buried runs', () => {
  const bend = { ...belt, bends: [{ x: 8, y: 3, z: 0 }] },
    end = site('b', 8, 8);
  const path = conveyorPath(bend, a, end, flat);
  expect(path.length).toBeGreaterThan(10);
  expect(path.every((p) => Number.isFinite(p.y))).toBe(true);
  const hit = projectConveyor(path, { x: 8, z: 0 });
  expect(hit?.point.y).toBeGreaterThan(2.7);
  expect(hit?.distance).toBeLessThan(0.6);
  expect(quoteLine(bend, [a, end], [], '', flat).issue).toBe('');
  for (const x of [0, 1])
    expect(quoteLine({ ...bend, bends: [{ x, y: 3, z: 0 }] }, [a, b], [], '', flat).issue).toMatch(
      /ramp/i
    );
  expect(
    quoteLine(belt, [a, b], [], '', { ground: (x) => (x > 7 && x < 9 ? 4 : 0) }).issue
  ).toMatch(/terrain/i);
  expect(quoteLine(belt, [a, b], [], '', { ground: () => undefined }).issue).toMatch(/terrain/i);
  expect(quoteLine(belt, [a, b, site('low', 8)], [], '', flat).issue).toBe('');
  expect(
    quoteLine(belt, [a, b, { ...site('high', 8), blueprintId: 'wind_turbine_01' }], [], '', flat)
      .issue
  ).toMatch(/bend|raise/i);
});
it('keeps grade-separated crossings independent and requires clearance beside another belt', () => {
  const c = site('c', 8, -8),
    d = site('d', 8, 8);
  const lower = { ...belt, id: 'low', from: 'c', to: 'd', bends: [] };
  const crossing = [a, b, c, d];
  expect(quoteLine(belt, crossing, [lower], '', flat).issue).toBe('');
  expect(quoteLine({ ...belt, bends: [] }, crossing, [lower], '', flat).issue).toMatch(
    /cross|clearance/i
  );
  for (const y of [1.24, 1.25]) {
    const draft = { ...belt, bends: belt.bends.map((p) => ({ ...p, y })) };
    expect(quoteLine(draft, crossing, [lower], '', flat).issue).toMatch(y < 1.25 ? /cross/ : /^$/);
  }
  expect(
    quoteLine({ ...belt, bends: [] }, [a, b, c], [{ ...lower, from: 'a', to: 'c' }], '', flat).issue
  ).toBe('');
  for (const spacing of [1.39, 1.4]) {
    const parallel = [a, b, site('c', -4, spacing), site('d', 20, spacing)];
    const issue = quoteLine({ ...belt, bends: [] }, parallel, [lower], '', flat).issue;
    expect(issue).toMatch(spacing < 1.4 ? /1.4/ : /^$/);
  }
});
it('grounds the visible posts and keeps a clear opening under the upper deck', () => {
  const path = conveyorPath(belt, a, b, flat);
  const lower = { ...belt, id: 'low', from: 'c', to: 'd', bends: [] };
  const c = site('c', 8, -8),
    d = site('d', 8, 8);
  const feet = conveyorSupports(path, flat, [conveyorPath(lower, c, d, flat)]);
  expect(feet.some((p) => p.y > 2)).toBe(true);
  expect(feet.every((p) => p.ground === 0 && Math.abs(p.x - 8) > 0.56)).toBe(true);
  const obstaclesAtCrossing = obstacles([a, b, c, d], [belt, lower], flat.ground).filter(
    (box) => box.id === 'utility:raised' && Math.abs(box.x - 8) < box.halfZ
  );
  expect(obstaclesAtCrossing.length).toBeGreaterThan(0);
  expect(obstaclesAtCrossing.every((box) => box.bottom > 2.9)).toBe(true);
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const [, deck] = conveyor(
      path.map((p) => new Vector3(p.x, p.y, p.z)),
      scene,
      feet
    );
    const bounds = deck.getBoundingInfo().boundingBox;
    expect(bounds.minimum.y).toBeCloseTo(-0.07);
    expect(bounds.maximum.y).toBeGreaterThan(3.4);
  } finally {
    engine.dispose();
  }
});

it('uses the saved height of a transit fitting and leaves the adjoining decks free of a building envelope', () => {
  class Junction extends StorageAutomation {
    readonly conveyorTransit = true;
    conveyorPorts(): AutomationConveyorPort[] {
      return [
        {
          id: 'junction',
          label: 'Junction',
          direction: 'bidirectional',
          offset: { x: 0, y: 0, z: 0 },
        },
      ];
    }
  }
  const fitting = { ...site('j', 8, 0, 2.29), blueprintId: 'test-fitting' };
  AutomationRegistry.register(fitting.blueprintId, new Junction());
  try {
    const first = { ...belt, to: 'j', toPort: 'junction', bends: [] };
    const second = { ...belt, id: 'second', from: 'j', fromPort: 'junction', bends: [] };
    expect(resolveConveyorPort(fitting, true)?.position).toEqual(fitting.position);
    expect(obstacles([fitting])).toEqual([]);
    const q = quoteLine(second, [a, b, fitting], [first], '', flat);
    expect(q.issue).toBe('');
    expect(q.length).toBeCloseTo(Math.hypot(8, 2));
    expect(validLine({ ...second, surveyLength: q.length }, ['iron'])).toBe(true);
    for (const invalid of [-1, 0, NaN, Infinity, 48.1])
      expect(validLine({ ...second, surveyLength: invalid }, ['iron'])).toBe(false);
  } finally {
    AutomationRegistry.unregister(fitting.blueprintId);
  }
});

it('projects the same elevated path for construction and for a 3D pick on the installed deck', () => {
  const engine = new NullEngine({
    renderWidth: innerWidth,
    renderHeight: innerHeight,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  try {
    const scene = new Scene(engine);
    const view = new ConstructionView(scene, { x: 8, y: 0, z: 0 });
    const path = conveyorPath(belt, a, b, flat);
    view.draw(path, '#ffffff', true);
    const preview = scene.getMeshByName('construction-preview');
    assert(preview);
    expect(preview.getBoundingInfo().boundingBox.maximum.y).toBeCloseTo(3.4, 1);
    const [, deck] = conveyor(
      path.map((p) => new Vector3(p.x, p.y, p.z)),
      scene
    );
    deck.metadata = { siteLineId: belt.id };
    deck.computeWorldMatrix(true);
    const screen = view.screenPoint({ x: 8, z: 0 }, 0.108, 3.29);
    assert(screen);
    const hit = view.pick(screen.x, screen.y);
    expect(hit.line).toBe(belt.id);
    assert(hit.point);
    expect(hit.point.y).toBeGreaterThan(3.3);
    expect(projectConveyor(path, hit.point)?.point.y).toBeCloseTo(3.29);
    view.draw([], '#ffffff', true);
    expect(preview.isDisposed()).toBe(true);
    view.dispose();
  } finally {
    engine.dispose();
  }
});

it('requires an available survey for nearby belts but ignores unloaded distant spans', () => {
  const draft = { ...belt, bends: [] };
  const existing = { ...draft, from: 'c', to: 'd', id: 'crossing' };
  const partial = { ground: (_x: number, z: number) => (z > 6 ? undefined : 0) };
  const near = [a, b, site('c', 8, -8), site('d', 8, 8)];
  expect(quoteLine(draft, near, [existing], '', flat).issue).toMatch(/cross/i);
  expect(quoteLine(draft, near, [existing], '', partial).issue).toMatch(/survey/i);
  const distant = [a, b, site('c', 40, -8), site('d', 40, 8)];
  expect(quoteLine(draft, distant, [existing], '', partial).issue).toBe('');
});

it('rejects a short reversal and opposing coincident decks even within the shared socket zones', () => {
  const reverse = {
    ...belt,
    bends: [
      { x: 8, z: 0 },
      { x: 7.5, z: 0 },
    ],
  };
  expect(quoteLine(reverse, [a, b], [], '', flat).issue).toMatch(/bend|back|between|overlap/i);
  const draft = { ...belt, bends: [] };
  const opposite = { ...draft, from: 'b', to: 'a', id: 'back' };
  expect(quoteLine(draft, [a, site('b', 4.5)], [opposite], '', flat).issue).toMatch(
    /between|overlap/i
  );
  const fork = { ...draft, to: 'c', id: 'fork' };
  expect(quoteLine(draft, [a, site('b', 4.5), site('c', 0, 4.5)], [fork], '', flat).issue).toBe('');
});

it('places obstacle posts exactly at rendered feet after an expanded factory wall clip', () => {
  const factory = { ...a, blueprintId: 'industrial_factory_01', factoryLayout: 1 as const };
  const sites = [factory, site('b', 24)];
  const raised = {
    ...belt,
    bends: [
      { x: 10, y: 3, z: 0 },
      { x: 16, y: 3, z: 0 },
    ],
  };
  const expanded = (id: string) => id === factory.id;
  const render = conveyorLayouts(sites, [raised], { ...flat, expanded }).get(raised.id);
  const posts = obstacles(sites, [raised], flat.ground, expanded).filter(
    (p) => p.id === 'utility:raised' && p.halfX === 0.116
  );
  expect(posts.length).toBeGreaterThan(2);
  expect(posts.map((p) => [p.x, p.z, p.top, p.bottom])).toEqual(
    render?.feet?.map((p) => [p.x, p.z, p.y, p.ground])
  );
});
