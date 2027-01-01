import { Color3, Mesh, MeshBuilder, StandardMaterial, Vector3, type Scene } from '@babylonjs/core';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import {
  mineCoilStart,
  mineLanding,
  mineLiftPoint,
  minePathPoint,
  mineFeederLength,
  mineFeederPath,
  MINE_RADIUS,
  MINE_SECTION,
} from '@/models/terrain/MinePath';
import { quarryAtWorkface } from './QuarryView';
import { engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { conveyor } from './ConveyorMesh';
import { conveyorSupports } from '@/models/building/ConveyorGeometry';

/** Read-only projection of paid sections and committed material parcels. */
export function startMineLifts(scene: Scene) {
  const production = useProductionStore(),
    buildings = useBuildingStore(),
    machines = useMachineStore();
  const metal = coatedMetal(scene, 'mine-lift-graphite', '#364450', 'utility'),
    orange = coatedMetal(scene, 'mine-lift-orange', '#bd6235', 'utility'),
    soil = coatedMetal(scene, 'mine-lift-regolith', '#7d3c28', 'utility');
  const light = new StandardMaterial('mine-lift-guide', scene);
  light.disableLighting = true;
  light.emissiveColor = Color3.FromHexString('#69ffd0');
  const cache = new Map<
    string,
    { key: string; meshes: Mesh[]; buckets: Mesh[]; motor: Mesh; head: Vector3; bottom: Vector3 }
  >();
  const homes = new Map<string, { key: string; meshes: Mesh[] }>();
  function remove(id: string) {
    const view = cache.get(id);
    if (view) {
      [...view.meshes, ...view.buckets, view.motor].forEach((m) => m.dispose());
      cache.delete(id);
    }
  }
  const observer = scene.onBeforeRenderObservable.add(() => {
    const live = new Set<string>();
    const homeLive = new Set<string>();
    for (const site of buildings.placedBuildings) {
      const unit = production.data.units[site.id],
        lift = unit?.mine?.lift,
        plan = unit?.quarryPlan;
      if (
        !unit?.mine ||
        !plan ||
        !scene.getTransformNodeByName(`placed_${site.id}_root`)?.isEnabled()
      )
        continue;
      const active = quarryAtWorkface(plan, engineToOre({ x: 0, y: 0, z: 0 })),
        engineBase = orePointToEngine(active.base);
      homeLive.add(site.id);
      const homeKey = [engineBase.x, engineBase.y, engineBase.z, active.yaw].join(':');
      if (homes.get(site.id)?.key !== homeKey) {
        homes.get(site.id)?.meshes.forEach((m) => m.dispose());
        const a = (active.yaw * Math.PI) / 180,
          dark: Mesh[] = [],
          paint: Mesh[] = [];
        const box = (
          x: number,
          y: number,
          z: number,
          w: number,
          h: number,
          d: number,
          colored = false
        ) => {
          const m = MeshBuilder.CreateBox(
            'mine-home-dock',
            { width: w, height: h, depth: d },
            scene
          );
          m.position.set(
            engineBase.x + Math.cos(a) * x + Math.sin(a) * z,
            engineBase.y + y,
            engineBase.z - Math.sin(a) * x + Math.cos(a) * z
          );
          m.rotation.y = a;
          (colored ? paint : dark).push(m);
        };
        box(0, 0.015, 0, 3.8, 0.03, 3.8);
        box(-3.2, 0.1, 0, 1.4, 0.2, 1.4);
        for (const side of [-1, 1]) {
          box(-3.2 + side * 0.65, 0.5, 0, 0.12, 0.8, 1.4, true);
          box(-3.2, 0.5, side * 0.65, 1.4, 0.8, 0.12, true);
          box(side * 2.4, 0.45, -1.7, 0.14, 0.9, 0.14, true);
        }
        const meshes: Mesh[] = [];
        for (const group of [dark, paint]) {
          const m = Mesh.MergeMeshes(group, true, true);
          if (m) {
            m.material = group === dark ? metal : orange;
            m.isPickable = false;
            m.metadata = { mineHomeId: site.id };
            meshes.push(m);
          }
        }
        homes.set(site.id, { key: homeKey, meshes });
      }
      if (!lift) continue;
      live.add(site.id);
      const key = [
        plan.id,
        lift.built,
        mineLanding(plan, unit.mine!.frontier),
        engineBase.x,
        engineBase.z,
        active.surfaceY,
      ].join(':');
      let view = cache.get(site.id);
      if (view?.key !== key) {
        remove(site.id);
        const toEngine = (p: { x: number; y: number; z: number }) => {
          const q = orePointToEngine(p);
          return new Vector3(q.x, q.y, q.z);
        };
        const head = toEngine(mineLiftPoint(active, -(lift.headRise ?? 0))),
          bottom = toEngine(
            mineLiftPoint(active, lift.built * MINE_SECTION - (lift.headRise ?? 0))
          );
        const dark: Mesh[] = [],
          paint: Mesh[] = [],
          meshes: Mesh[] = [];
        const box = (
          name: string,
          w: number,
          h: number,
          d: number,
          offset: Vector3,
          painted = false
        ) => {
          const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
          m.position.copyFrom(offset);
          (painted ? paint : dark).push(m);
          return m;
        };
        box('lift-head', 1.5, 1.1, 1.3, head.add(new Vector3(0, 0.65, 0)), true);
        const yaw = (active.yaw * Math.PI) / 180,
          right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        const height = Math.max(0.25, lift.built * MINE_SECTION);
        for (const side of [-1, 1])
          box(
            'lift-rail',
            0.14,
            height,
            0.2,
            head.add(right.scale(0.39 * side)).add(new Vector3(0, -height / 2, 0))
          );
        for (let n = 0; n <= lift.built; n++)
          box(
            'lift-section',
            1.05,
            0.14,
            0.8,
            head.add(new Vector3(0, -n * MINE_SECTION, 0)),
            true
          );
        for (const group of [dark, paint]) {
          const merged = Mesh.MergeMeshes(group, true, true);
          if (merged) {
            merged.material = group === dark ? metal : orange;
            meshes.push(merged);
          }
        }
        const surface = mineFeederPath(active, lift).map(toEngine);
        const feet = conveyorSupports(surface, {
          ground: (x, z) => globalThis.terrainManager?.sampleHeightAtEngine(x, z)?.y,
        });
        for (const [i, m] of conveyor(surface, scene, feet).entries()) {
          m.material = i === 0 ? light : metal;
          meshes.push(m);
        }
        const start = mineCoilStart(active);
        for (
          let s = start;
          s <= mineLanding(active, unit.mine!.frontier) + 0.01;
          s += 2 * Math.PI * MINE_RADIUS
        ) {
          const p = minePathPoint(active, s),
            depth = active.surfaceY - p.y;
          if (depth + (lift.headRise ?? 0) > lift.built * MINE_SECTION) break;
          const a = toEngine({
              ...p,
              x: p.x + right.x * 2.6,
              z: p.z + right.z * 2.6,
              y: p.y + 0.8,
            }),
            b = toEngine({ ...mineLiftPoint(active, depth), y: p.y + 0.8 });
          for (const [i, m] of conveyor([a, b], scene, []).entries()) {
            m.material = i === 0 ? light : metal;
            meshes.push(m);
          }
        }
        const motor = MeshBuilder.CreateCylinder(
          'mine-lift-drill',
          { diameter: 1.05, height: 0.45, tessellation: 12 },
          scene
        );
        motor.material = metal;
        motor.position.copyFrom(bottom).y -= 0.25;
        const buckets = Array.from({ length: 16 }, (_, i) => {
          const m = MeshBuilder.CreateBox(
            'mine-lift-load-' + i,
            { width: 0.5, height: 0.36, depth: 0.5 },
            scene
          );
          m.material = soil;
          m.setEnabled(false);
          return m;
        });
        [...meshes, ...buckets, motor].forEach((m) => {
          m.isPickable = false;
          m.metadata = { mineLiftId: site.id };
        });
        view = { key, meshes, buckets, motor, head, bottom };
        cache.set(site.id, view);
      }
      const powered =
        machines.isMachineEnabled(site.id) && machines.isMachinePowered(site.id, 'excavator_01');
      if (powered && unit.mine!.enabled && !lift.blocked && lift.assembly > 0)
        view.motor.rotation.y += scene.getEngine().getDeltaTime() * 0.006;
      const surface = mineFeederPath(active, lift),
        length = mineFeederLength(active, lift);
      view.buckets.forEach((m, i) => {
        const p = lift.parcels[i],
          shown = m.isEnabled();
        m.setEnabled(!!p);
        if (!p) return;
        let target = mineLiftPoint(
          active,
          Math.max(0, p.remaining - length) - (lift.headRise ?? 0)
        );
        if (p.remaining <= length) {
          let walked = length - p.remaining;
          for (let j = 1; j < surface.length; j++) {
            const a = surface[j - 1],
              b = surface[j],
              distance = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
            if (walked <= distance || j === surface.length - 1) {
              const t = Math.min(1, walked / (distance || 1));
              target = {
                x: a.x + (b.x - a.x) * t,
                y: a.y + (b.y - a.y) * t + 0.25,
                z: a.z + (b.z - a.z) * t,
              };
              break;
            }
            walked -= distance;
          }
        }
        const q = orePointToEngine(target);
        const t = shown ? 1 - Math.exp((-6 * scene.getEngine().getDeltaTime()) / 1000) : 1;
        m.position = Vector3.Lerp(m.position, new Vector3(q.x, q.y + 0.2, q.z), t);
      });
    }
    for (const id of cache.keys()) if (!live.has(id)) remove(id);
    for (const [id, home] of homes)
      if (!homeLive.has(id)) {
        home.meshes.forEach((m) => m.dispose());
        homes.delete(id);
      }
  });
  scene.onDisposeObservable.addOnce(() => {
    scene.onBeforeRenderObservable.remove(observer);
    for (const id of cache.keys()) remove(id);
    for (const home of homes.values()) home.meshes.forEach((m) => m.dispose());
    homes.clear();
    light.dispose();
  });
}
