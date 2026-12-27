import { describe, expect, it, vi } from 'vitest';
import {
  FreeCamera,
  NullEngine,
  Scene,
  Vector3,
  Quaternion,
  TransformNode,
  Ray,
} from '@babylonjs/core';
import {
  copyPlan,
  floorY,
  planIssue,
  planRadius,
  plotCost,
  portDistance,
  presetPlan,
} from '@/models/building/FloorPlan';
import { districtRoutes, point, lanes, TOWER } from '@/services/DistrictRoutes';
import { liftAt, roomAt } from '@/services/StationLift';
import { modularTower } from '@/models/building/ModularTower';
import { reportOccupants } from '@/models/building/PressureDoors';
import { detailScale } from '@/models/performance/ApplyQuality';

function site(id: string, x: number, z: number, yaw = 0) {
  const { y, w } = Quaternion.RotationYawPitchRoll(yaw, 0, 0);
  return {
    id,
    blueprintId: TOWER,
    position: { x, y: 0, z },
    rotation: { x: 0, y, z: 0, w },
    placedByPlayerId: 'visitor',
    floorPlan: presetPlan(),
  };
}
describe('Modular residence', () => {
  it('rejects unsupported and unreachable additions without altering the saved floor', () => {
    for (const name of ['Court', 'Spire', 'Wing']) expect(planIssue(presetPlan(name))).toBe('');
    const plan = presetPlan(),
      draft = copyPlan(plan);
    if (!draft) throw new Error('Expected valid preset');
    draft.floors[1] = 'G' + draft.floors[1].slice(1);
    expect(planIssue(draft)).toMatch(/support/);
    draft.floors[0] = draft.floors[1];
    expect(planIssue(draft)).toMatch(/path/);
    expect(copyPlan(draft)).toBeUndefined();
    expect(copyPlan({ floors: ['C', 'C'], link: 'tube' })).toBeUndefined();
    expect(planIssue(plan)).toBe('');
    expect(planRadius(plan)).toBeGreaterThan(8.48);
    const cost = { Iron: 12, Regolith: 20, Wire: 6 };
    expect(plotCost(cost, plan)).toEqual({ Iron: 22, Regolith: 35, Wire: 11 });
    plan.floors.push(plan.floors[1]);
    expect(plotCost(cost, plan).Iron).toBe(22);
  });
  it('meets rotated doors at transit height and does not assign two links to one berth', () => {
    const a = site('a', 0, 0, Math.PI / 2),
      b = site('b', 31, 0);
    b.position.y = 1;
    a.floorPlan.link = 'tube';
    expect(roomAt([a], new Vector3(4, 1, 0))?.name).toBe('Garden');
    const [link] = districtRoutes([b, a], () => 0);
    expect(link).toMatchObject({ sideA: 0, sideB: 3, kind: 'tube' });
    expect(link.start.x).toBeCloseTo(portDistance(a.floorPlan.floors[1], 0));
    expect(link.start.y).toBeCloseTo(floorY(1));
    expect(point(link, link.length).y).toBeCloseTo(1 + floorY(1));
    expect(point(link, link.length).x).toBeCloseTo(25);
    const routes = districtRoutes([a, b, site('c', 29, 13)], () => 0);
    const sockets = routes.flatMap((l) => [l.a.id + l.sideA, l.b.id + l.sideB]);
    expect(new Set(sockets).size).toBe(sockets.length);
  });
  it('opens connected doors for approaching residents, closes behind them and seals a detached berth', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      scene.activeCamera = new FreeCamera('visitor', new Vector3(0, 9, 20), scene);
      vi.spyOn(engine, 'getDeltaTime').mockReturnValue(50);
      const a = site('west', 0, 0),
        b = site('east', 30, 0);
      const root = modularTower(scene, 'placed_west', a.floorPlan);
      root.metadata.buildingId = a.id;
      const advance = (n = 12) => {
        for (let i = 0; i < n; i++) {
          for (const node of scene.transformNodes) node.computeWorldMatrix(true);
          for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
          scene.onBeforeRenderObservable.notifyObservers(scene);
        }
      };
      advance();
      const docks = () =>
        root.getChildMeshes().filter((m) => m.isEnabled() && m.metadata?.slidingDoor === 'bridge');
      expect(docks()).toHaveLength(0);
      lanes.set(
        scene,
        districtRoutes([a, b], () => 0)
      );
      advance();
      expect(docks()).toHaveLength(2);
      const leaf = docks()[1].parent as TransformNode;
      const blocked = () =>
        scene.pickWithRay(
          new Ray(new Vector3(4, 6.7, 0.2), Vector3.Right(), 4),
          (m) => m.isEnabled() && m.isVisible && m.isDescendantOf(root)
        )?.hit;
      expect(blocked()).toBe(true);
      reportOccupants(scene, [{ x: 5.7, y: 0.08, z: 0 }]);
      advance();
      expect(leaf.position.x).toBe(0);
      reportOccupants(scene, [{ x: 5.7, y: 5.4, z: 0 }]);
      advance();
      expect(Math.abs(leaf.position.x)).toBeCloseTo(0.965);
      expect(blocked()).toBe(false);
      reportOccupants(scene, []);
      advance(18);
      expect(leaf.position.x).toBe(0);
      lanes.set(scene, []);
      advance();
      expect(docks()).toHaveLength(0);
      expect(blocked()).toBe(true);
      expect(liftAt(scene, [a], new Vector3(0, 6.38, 0))?.current).toBe(1);
      expect(liftAt(scene, [a], new Vector3(4, 6.38, 0))).toBeUndefined();
      root.dispose(false, false);
      advance();
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
  it('caps supersampling at UHD and the GPU texture limit without reducing native size', () => {
    expect(detailScale(1280, 820, 8192)).toBeCloseTo(2 / 3);
    expect(detailScale(3840, 2160, 8192)).toBe(1);
    expect(detailScale(3000, 1080, 3600)).toBeCloseTo(1 / 1.2);
    expect(detailScale(5000, 3000, 8192)).toBe(1);
  });
});
