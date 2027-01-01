import { Color3, Constants, Mesh, StandardMaterial, VertexData, type Scene } from '@babylonjs/core';
import type { Point2 } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';

type State = 'walking' | 'blocked' | 'planning' | 'arrived';
type Profile = readonly (readonly [offset: number, alpha: number])[];

const halo: Profile = [
  [0, 0.7],
  [0.44, 0.44],
  [0.78, 0.18],
  [1.12, 0],
];
const ring: Profile = [
  [0, 0.28],
  [0.48, 0.12],
  [0.66, 1],
  [0.79, 1],
  [1.12, 0],
];
const stripe: Profile = [
  [-0.37, 0],
  [-0.09, 1],
  [0.09, 1],
  [0.37, 0],
];

function ground(x: number, z: number) {
  return typeof window !== 'undefined'
    ? window.terrainManager?.sampleHeightAtEngine?.(x, z)?.y
    : undefined;
}

// Sweep a transparent cross-section around a ring or along the route.
// Omit breaks in streamed terrain instead of drawing a bridge to elevation zero.
class Ribbon {
  private positions: number[] = [];
  private colors: number[] = [];
  readonly indices: number[] = [];
  private previous = -1;

  row(x: number, z: number, dx: number, dz: number, profile: Profile, alpha = 1, flat = false) {
    const start = this.positions.length / 3;
    for (const [offset, opacity] of profile) {
      const px = x + dx * offset;
      const pz = z + dz * offset;
      const y = flat ? 0 : ground(px, pz);
      if (y === undefined) {
        this.previous = -1;
        return;
      }
      this.positions.push(px, y + 0.105, pz);
      this.colors.push(1, 1, 1, opacity * alpha);
    }
    if (this.previous >= 0) {
      for (let i = 1; i < profile.length; i++) {
        const a = this.previous + i,
          b = start + i;
        this.indices.push(a - 1, a, b, b, b - 1, a - 1);
      }
    }
    this.previous = start;
  }

  circle(x: number, z: number, profile: Profile, flat = false) {
    for (let i = 0; i <= 36; i++) {
      const angle = (i * Math.PI) / 18;
      this.row(x, z, Math.cos(angle), Math.sin(angle), profile, 1, flat);
    }
  }

  end() {
    this.previous = -1;
  }

  apply(mesh: Mesh) {
    mesh.setEnabled(this.indices.length > 0);
    if (!this.indices.length) return;
    const data = new VertexData();
    data.positions = this.positions;
    data.colors = this.colors;
    data.indices = this.indices;
    data.hasVertexAlpha = true;
    data.applyToMesh(mesh);
    // Trimming indexCount turns the initially global submesh into a partial
    // draw. Babylon then sorts transparency using the submesh's own bounds.
    // The original route bounds continue to contain every remaining segment.
    mesh.subMeshes[0].setBoundingInfo(mesh.getBoundingInfo());
  }
}

/** World-space feedback only. The runner owns the route and all movement. */
export class ConstructionTrail {
  private readonly route: Mesh;
  private readonly foot: Mesh;
  private readonly material: StandardMaterial;
  private readonly motion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private state?: State;
  private origin?: Point2;
  private points: Point2[] = [];
  private cuts: number[] = [];
  private step = 1;

  constructor(scene: Scene) {
    this.material = new StandardMaterial('construction-trail', scene);
    this.material.disableLighting = true;
    this.material.backFaceCulling = false;
    this.material.alpha = 0.9;
    this.route = new Mesh('construction-trail', scene);
    this.foot = new Mesh('construction-foot-glow', scene);
    for (const mesh of [this.route, this.foot]) {
      mesh.isPickable = false;
      mesh.material = this.material;
      mesh.setEnabled(false);
    }
    const glow = new Ribbon();
    glow.circle(0, 0, halo, true);
    glow.apply(this.foot);
    this.foot.setEnabled(false);
  }

  show(from: Point2, remaining: readonly Point2[], state: State) {
    if (!remaining.length) return this.hide();
    const origin = WorldManager.getTerrainOrigin();
    if (
      this.state !== state ||
      this.origin?.x !== origin.x ||
      this.origin.z !== origin.z ||
      remaining.length !== this.points.length ||
      remaining.some((p, i) => p.x !== this.points[i].x || p.z !== this.points[i].z)
    ) {
      this.state = state;
      this.origin = origin;
      this.points = remaining.map(({ x, z }) => ({ x, z }));
      this.draw(from, remaining, origin, state);
    }
    this.material.alpha =
      this.motion && this.motion.matches ? 0.9 : 0.89 + 0.09 * Math.sin(performance.now() * 0.003);
    if (state !== 'walking') return;

    // The destination is first in the index buffer. Trim passed strips by
    // shortening the draw range, leaving both geometry and dash phase fixed.
    if (this.route.isEnabled() && this.cuts.length) {
      const distance = Math.hypot(from.x - remaining[0].x, from.z - remaining[0].z);
      const end = Math.min(this.cuts.length - 1, Math.round(distance / this.step));
      this.route.subMeshes[0].indexCount = this.cuts[end];
    }
    const x = from.x - origin.x;
    const z = from.z - origin.z;
    const y = ground(x, z);
    this.foot.setEnabled(y !== undefined);
    if (y === undefined) return;
    this.foot.position.set(x, y, z);
    this.foot.rotation.z = Math.atan(((ground(x + 0.6, z) ?? y) - (ground(x - 0.6, z) ?? y)) / 1.2);
    this.foot.rotation.x = Math.atan(((ground(x, z - 0.6) ?? y) - (ground(x, z + 0.6) ?? y)) / 1.2);
  }

  private draw(from: Point2, points: readonly Point2[], origin: Point2, state: State) {
    this.foot.setEnabled(false);
    this.cuts = [];
    const tint = state === 'blocked' ? '#ffb555' : state === 'planning' ? '#83ceff' : '#77ffdc';
    // A rejected click can be directly under a solid building. Keep the X
    // legible there, while the walking trail stays depth-tested on the ground.
    this.material.depthFunction = state === 'blocked' ? Constants.ALWAYS : 0;
    this.material.emissiveColor = Color3.FromHexString(tint);
    const ribbon = new Ribbon();
    const goal = points[points.length - 1];
    const x = goal.x - origin.x;
    const z = goal.z - origin.z;
    if (state !== 'blocked') ribbon.circle(x, z, ring);
    if (state === 'blocked') {
      for (const side of [-1, 1]) {
        ribbon.end();
        for (const s of [-0.66, 0, 0.66]) ribbon.row(x + s, z + side * s, -side, 1, stripe);
      }
    }
    if (state === 'walking') {
      let travelled = 0;
      for (let i = points.length - 1; i >= 0; i--) {
        const a = points[i];
        const b = points[i - 1] ?? from;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        if (!length || !Number.isFinite(length)) continue;
        const steps = Math.min(512, Math.ceil(length / 0.35));
        this.step = length / steps;
        ribbon.end();
        for (let j = 0; j <= steps; j++) {
          const d = travelled + j * this.step;
          if (d >= 0.85) {
            const alpha = (d - 0.85) % 1.65 < 1.1 ? 0.94 : 0.18;
            ribbon.row(
              a.x - origin.x + (dx * j) / steps,
              a.z - origin.z + (dz * j) / steps,
              -dz / length,
              dx / length,
              stripe,
              alpha
            );
          }
          if (i === 0) this.cuts.push(ribbon.indices.length);
        }
        travelled += length;
      }
    }
    ribbon.apply(this.route);
  }

  hide() {
    this.state = undefined;
    this.route.setEnabled(false);
    this.foot.setEnabled(false);
  }

  dispose() {
    this.route.dispose();
    this.foot.dispose();
    this.material.dispose();
  }
}
