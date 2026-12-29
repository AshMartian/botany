import { Mesh, Scene, Vector3, VertexData, type Material } from '@babylonjs/core';
import type { VolumeSettlement } from '@/models/terrain/VolumeTypes';
import { fallingTerrainPose } from '@/models/terrain/ExcavationFall';
import { orePointToEngine } from '@/models/terrain/OreCoordinates';

/** Bounded ballistic render bodies. The settled CSG is the collision/save
 * authority from commit; these bodies cannot be mined or grant duplicate stock.
 * Initial load/travel restores the final geometry without replaying old falls. */
export class ExcavationFallView {
  private active: { mesh: Mesh; start: Vector3; drop: number; elapsed: number }[] = [];
  private seen = new Set<string>();
  private initialized = false;
  constructor(private scene: Scene) {
    scene.onBeforeRenderObservable.add(() =>
      this.step(Math.min(0.1, scene.getEngine().getDeltaTime() / 1000))
    );
    scene.onDisposeObservable.add(() => this.clear());
  }
  sync(events: readonly VolumeSettlement[], material: Material, rebase: boolean) {
    if (rebase) this.clear();
    for (const event of events) {
      if (this.seen.has(event.id)) continue;
      this.seen.add(event.id);
      if (!this.initialized || rebase || this.active.length >= 32) continue;
      const mesh = new Mesh(`falling-terrain:${event.id}`, this.scene),
        vd = new VertexData();
      vd.positions = event.positions;
      const indices: number[] = [];
      for (let i = 0; i < event.indices.length; i += 3)
        indices.push(event.indices[i + 2], event.indices[i + 1], event.indices[i]);
      vd.indices = indices;
      const normals: number[] = [];
      VertexData.ComputeNormals(event.positions, indices, normals);
      vd.normals = normals;
      vd.applyToMesh(mesh);
      mesh.material = material;
      mesh.isPickable = false;
      mesh.checkCollisions = false;
      mesh.receiveShadows = true;
      mesh.metadata = { fallingTerrain: true, gravity: 3.71, drop: event.drop };
      const start = orePointToEngine(event.origin);
      mesh.position.copyFrom(start);
      this.active.push({ mesh, start, drop: event.drop, elapsed: 0 });
    }
    // Bound history by the live events, rather than retaining removed chart IDs.
    this.seen = new Set(events.map((e) => e.id));
    this.initialized = true;
  }
  step(dt: number) {
    if (!this.active.length) return;
    for (const body of this.active) {
      body.elapsed += dt;
      const pose = fallingTerrainPose(body.drop, body.elapsed);
      body.mesh.position.y = body.start.y - pose.distance;
      if (pose.landed) body.mesh.dispose();
    }
    this.active = this.active.filter((b) => !b.mesh.isDisposed());
  }
  clear() {
    for (const b of this.active) b.mesh.dispose();
    this.active = [];
  }
}
