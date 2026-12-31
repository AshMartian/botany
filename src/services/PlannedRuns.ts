import {
  Color3,
  MeshBuilder,
  StandardMaterial,
  Vector3,
  type Mesh,
  type Scene,
} from '@babylonjs/core';
import { conveyorPath, explicitConveyor } from '@/models/building/ConveyorGeometry';
import { linePath, lineTools, type SiteLine } from '@/models/building/SitePlan';
import { gasPipe, gases } from '@/models/machines/PipeMedia';
import type { ProductionSite, ProductionState } from '@/models/machines/Production';
import { planningSites, progressOf } from '@/models/machines/Worksite';
import WorldManager from '@/models/terrain/WorldManager';

// Reuse the final curve for both picking and the survey stroke. A dashed
// outline and stationary arrows distinguish a plan from a working line.
function stroke(
  scene: Scene,
  line: SiteLine,
  a: ProductionSite,
  b: ProductionSite,
  fraction: number,
  deck?: Vector3[]
) {
  const points = deck ? [] : linePath(line, a.position, b.position);
  const terrain = window.terrainManager;
  const path: Vector3[] = deck ?? [];
  for (let i = 1; i < points.length; i++) {
    const first = points[i - 1],
      last = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(first.x - last.x, first.z - last.z) / 0.32));
    for (let n = i === 1 ? 0 : 1; n <= steps; n++) {
      const x = first.x + ((last.x - first.x) * n) / steps,
        z = first.z + ((last.z - first.z) * n) / steps;
      const ground = terrain?.sampleHeightAtEngine(x, z);
      if (!ground) return;
      const y = Math.max(
        ground.y,
        a.foundationId ? a.position.y : -Infinity,
        b.foundationId ? b.position.y : -Infinity
      );
      path.push(
        new Vector3(x, y + (line.kind === 'wire' ? 0.22 : line.kind === 'pipe' ? 0.34 : 0.48), z)
      );
    }
  }
  if (path.length < 2) return;
  const radius = line.kind === 'belt' ? 0.24 : 0.105;
  const color = Color3.FromHexString(
    gasPipe(line) ? gases[line.item].color : lineTools[line.kind].color
  );
  const tube = MeshBuilder.CreateTube(
    'planned-' + line.id,
    { path, radius, tessellation: 8 },
    scene
  );
  const mat = new StandardMaterial('survey-' + line.id, scene);
  mat.disableLighting = true;
  mat.emissiveColor = color;
  mat.alpha = 0.24 + 0.42 * fraction;
  tube.material = mat;
  tube.metadata = { siteLineId: line.id, plannedRun: true };
  tube.isPickable = false;
  const marks: Vector3[][] = [];
  let distance = 0,
    arrow = 1;
  for (let i = 1; i < path.length; i++) {
    const start = path[i - 1].add(new Vector3(0, radius + 0.02, 0)),
      end = path[i].add(new Vector3(0, radius + 0.02, 0));
    const forward = end.subtract(start);
    const len = forward.length();
    if (len < 0.0001) continue;
    if (distance % 0.88 < 0.54) marks.push([start, end]);
    distance += len;
    if (distance >= arrow) {
      forward.normalize();
      const right = new Vector3(-forward.z, 0, forward.x).scale(0.28);
      const base = end.subtract(forward.scale(0.34));
      marks.push([base.subtract(right), end, base.add(right)]);
      arrow += 2.6;
    }
  }
  const ticks = MeshBuilder.CreateLineSystem('survey-arrows', { lines: marks }, scene);
  ticks.parent = tube;
  ticks.color = Color3.Lerp(color, Color3.White(), 0.55);
  ticks.isPickable = false;
  tube.onDisposeObservable.addOnce(() => {
    mat.dispose();
  });
  return tube;
}
export function plannedRuns(scene: Scene) {
  const displayed = new Map<string, { key: string; mesh: Mesh }>();
  scene.onDisposeObservable.addOnce(() => displayed.clear());
  return (state: ProductionState, placed: readonly ProductionSite[]) => {
    const orders = state.lineSites;
    if (!orders && !displayed.size) return;
    const sites = new Map(
      planningSites(state, placed, WorldManager.getSpatialOrigin()).map((s) => [s.id, s])
    );
    const keep = new Set<string>();
    for (const o of Object.values(orders ?? {})) {
      const { line } = o;
      const a = sites.get(line.from),
        b = sites.get(line.to);
      if (
        !a ||
        !b ||
        !window.terrainManager?.sampleHeightAtEngine(a.position.x, a.position.z) ||
        !window.terrainManager.sampleHeightAtEngine(b.position.x, b.position.z)
      )
        continue;
      const fraction = progressOf(o).fraction;
      const deck = explicitConveyor(line)
        ? conveyorPath(line, a, b, {
            ground: (x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y,
            expanded: (id) => state.units[id]?.expanded === true,
          }).map((p) => new Vector3(p.x, p.y, p.z))
        : undefined;
      const key = JSON.stringify([line, a.position, b.position, fraction, deck]);
      const prev = displayed.get(line.id);
      if (prev?.key !== key) {
        prev?.mesh.dispose();
        const mesh = stroke(scene, line, a, b, fraction, deck);
        if (!mesh) continue;
        displayed.set(line.id, { key, mesh });
      }
      keep.add(line.id);
    }
    for (const [id, record] of displayed)
      if (!keep.has(id)) {
        record.mesh.dispose();
        displayed.delete(id);
      }
  };
}
