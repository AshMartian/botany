import {
  Mesh,
  PBRMaterial,
  TransformNode,
  VertexBuffer,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { SEEDER } from '@/models/machines/Irrigation';
import type { ProductionSite } from '@/models/machines/Production';
import type { OutdoorStand } from '@/models/biology/Outdoor';
import { applyCondition, fruitStage } from '@/models/biology/PlantCondition';
import { buildSpecimen } from '@/models/biology/Specimen';
import { crown, growingRoom } from '@/models/biology/PlantSpace';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { getSurfaceQuality } from '@/models/scene/SurfaceMaterials';

type Heights = (x: number, z: number) => number | undefined;
type Plants = OutdoorStand['plants'];

// One dynamic batch of narrow droplets for all four spray heads. The tips
// match buildMossSeeder. Each arc lands on the slope at a planted position.
function spray(root: TransformNode, yaw: number) {
  const count = 96;
  const positions = new Float32Array(count * 12);
  const data = new VertexData();
  const indices = [],
    colors = [];
  for (let i = 0; i < count; i++) {
    const j = i * 4;
    indices.push(j, j + 1, j + 2, j + 2, j + 3, j);
    for (const alpha of [0.05, 0.83, 0.55, 0.83]) colors.push(0.57, 0.91, 1, alpha);
  }
  data.indices = indices;
  data.positions = positions;
  data.colors = colors;
  const mesh = new Mesh(root.name + '_spray', root.getScene());
  data.applyToMesh(mesh, true);
  mesh.parent = root;
  mesh.hasVertexAlpha = true;
  mesh.isPickable = false;
  const m = new PBRMaterial(mesh.name + '_mist', root.getScene());
  m.unlit = true;
  m.backFaceCulling = false;
  m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  mesh.material = m;
  mesh.onDisposeObservable.addOnce(() => m.dispose());
  let jets: { x: number; z: number; dx: number; dz: number; dy: number }[] = [];
  return {
    mesh,
    aim(plants: Plants, heights: number[]) {
      jets = plants.map((p, i) => {
        const a = Math.atan2(p.x, p.z) - yaw;
        const angle = yaw + ((Math.floor(a / (Math.PI / 2)) + 0.5) * Math.PI) / 2;
        const x = Math.sin(angle) * 1.071,
          z = Math.cos(angle) * 1.071;
        return { x, z, dx: p.x - x, dz: p.z - z, dy: heights[i] - 2.034 };
      });
    },
    draw(time: number) {
      const forward = root.getScene().activeCamera?.getForwardRay().direction;
      if (!forward) return;
      for (let i = 0; i < count; i++) {
        const { x, z, dx, dz, dy } = jets[i % jets.length];
        const t = (time * (1.21 + 0.08 * (i % 5)) + i * 0.618034) % 1;
        const a = dx + 0.34 * Math.sin(i * 5.1),
          b = dz + 0.34 * Math.cos(i * 3.2);
        const u = x + t * a,
          v = z + t * b;
        const h = 2.034 + (dy + 1.8) * t - 1.8 * t * t;
        // Keep even edge-on sprays visible. The short axis is perpendicular to
        // both the flow and the camera, while the long axis follows gravity.
        const vertical = dy + 1.8 - 3.6 * t;
        const q = vertical * forward.z - b * forward.y;
        const r = b * forward.x - a * forward.z;
        const s = a * forward.y - vertical * forward.x;
        const w = (0.006 + 0.011 * t) / Math.max(0.1, Math.hypot(q, r, s));
        const j = i * 12;
        positions[j] = u - 0.043 * a;
        positions[j + 1] = h - 0.043 * vertical;
        positions[j + 2] = v - 0.043 * b;
        positions[j + 3] = u - w * q;
        positions[j + 4] = h - w * r;
        positions[j + 5] = v - w * s;
        positions[j + 6] = u + 0.009 * a;
        positions[j + 7] = h + 0.009 * vertical;
        positions[j + 8] = v + 0.009 * b;
        positions[j + 9] = u + w * q;
        positions[j + 10] = h + w * r;
        positions[j + 11] = v + w * s;
      }
      mesh.updateVerticesData(VertexBuffer.PositionKind, positions, true);
    },
  };
}

function mount(scene: Scene, site: ProductionSite) {
  const root = new TransformNode('outdoor_' + site.id, scene);
  const visible = new Map<number, { node: TransformNode; key: string }>();
  let mist: ReturnType<typeof spray> | undefined;
  return {
    root,
    far: false,
    water(time: number) {
      mist?.draw(time);
    },
    refresh(site: ProductionSite, stand: OutdoorStand, ground: Heights, far: boolean) {
      const { plants } = stand;
      root.position.copyFromFloats(site.position.x, site.position.y, site.position.z);
      const heights = plants.map((p) => {
        const y = ground(root.position.x + p.x, root.position.z + p.z);
        return (y ?? root.position.y) - root.position.y;
      });
      if (stand.spray > 0 && plants.length) {
        mist ??= spray(root, rotationYaw(site.rotation));
        mist.aim(plants, heights);
      } else {
        mist?.mesh.dispose();
        mist = undefined;
      }
      const crowns = plants.map((p) => crown(p, p.genes));
      const fixtures = [{ x: 0, z: 0, radius: 1.16, top: 2.46 }];
      for (const [i, p] of plants.entries()) {
        const stage = Math.floor(p.growth * (far ? 5 : 18));
        const room = growingRoom(crowns[i], crowns, fixtures);
        const fruit = fruitStage(p);
        const key = JSON.stringify([p.genes.key, stage, far, room.planes, fruit]);
        let old = visible.get(p.id);
        if (!old || old.key !== key) {
          old?.node.dispose();
          const node = buildSpecimen(
            root,
            p.genes,
            stage / (far ? 5 : 18),
            far,
            room,
            undefined,
            fruit
          );
          const mesh = node.getChildMeshes()[0];
          if (!far) registerObjectShadow(mesh);
          node.metadata = { plantId: p.id };
          old = { node, key };
          visible.set(p.id, old);
        }
        old.node.position.set(p.x, heights[i] - 0.008, p.z);
        applyCondition(old.node, p);
      }
      for (const [id, plant] of visible) {
        if (plants.some((p) => p.id === id)) continue;
        plant.node.dispose();
        visible.delete(id);
      }
    },
  };
}

// A rendering adapter only. The simulation owns spread, water use and death.
// Sparse scans keep distant machines and dry pipes off the render hot path.
export function outdoorView(scene: Scene, ground: Heights) {
  const plots = new Map<string, ReturnType<typeof mount>>();
  let elapsed = 1,
    time = 0;
  return (
    sites: readonly ProductionSite[],
    stands: Record<string, OutdoorStand> | undefined,
    dt: number
  ) => {
    if (!stands && !plots.size) return;
    elapsed += dt;
    time += dt;
    if (elapsed >= 0.2) {
      elapsed = 0;
      const eye = scene.activeCamera?.globalPosition;
      const low = getSurfaceQuality(scene) === 'low';
      const nearby = [];
      if (eye && stands)
        for (const site of sites) {
          if (site.blueprintId !== SEEDER) continue;
          const stand = stands[site.id];
          if (!stand?.plants.length) continue;
          const { x, y, z } = site.position;
          const d2 = (eye.x - x) ** 2 + (eye.y - y) ** 2 + (eye.z - z) ** 2;
          if (d2 > (low ? 23 : 38) ** 2) continue;
          nearby.push({ site, stand, d2 });
        }
      nearby.sort((a, b) => a.d2 - b.d2);
      const shown = nearby.slice(0, low ? 1 : 3);
      for (const [id, plot] of plots) {
        if (shown.some(({ site }) => site.id === id)) continue;
        plot.root.dispose();
        plots.delete(id);
      }
      for (const { site, stand, d2 } of shown) {
        const plot = plots.get(site.id) ?? mount(scene, site);
        plots.set(site.id, plot);
        plot.far = low || d2 > (plot.far ? 11 : 14) ** 2;
        plot.refresh(site, stand, ground, plot.far);
      }
    }
    for (const plot of plots.values()) plot.water(time);
  };
}
