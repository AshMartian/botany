import { detailSurface, projectDetailUVs } from '@/models/scene/SurfaceMaterials';
import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { BackhoeRig } from '@/models/building/BackhoeRig';
import {
  backhoeDebris,
  backhoeGrain,
  type ScoopContact,
  type BucketMotion,
} from '@/models/terrain/BackhoeMotion';

/** Three bounded decorative meshes per working bucket. No terrain or inventory writes. */
export class BackhoeSoilView {
  private load: Mesh;
  private grains: Mesh;
  private debris: Mesh;
  private soil: PBRMaterial;
  constructor(readonly rig: BackhoeRig) {
    const scene = rig.root.getScene();
    this.soil = new PBRMaterial(rig.root.name + '_soil_material', scene);
    this.soil.albedoColor = Color3.FromHexString('#79513a').toLinearSpace();
    this.soil.metallic = 0;
    this.soil.roughness = 1;
    detailSurface(this.soil, 'stone');
    this.load = new Mesh(rig.root.name + '_soil_load', scene);
    // Small irregular mound with a flat underside, baked once. Two rings and
    // a crown read as loose soil rather than a suspended smooth sphere.
    const positions: number[] = [],
      indices: number[] = [];
    const point = (ring: number, i: number): number[] => {
      i %= 12;
      const angle = (i * Math.PI) / 6;
      const radius = ring === 0 ? 0.5 : 0.28 + Math.sin(i * 2.1) * 0.035;
      return [
        Math.cos(angle) * radius,
        ring === 0 ? 0 : 0.62 + Math.cos(i * 1.7) * 0.09,
        Math.sin(angle) * radius,
      ];
    };
    const triangle = (a: number[], b: number[], c: number[]) => {
      const first = positions.length / 3;
      positions.push(...a, ...b, ...c);
      // Babylon's left-handed face normal uses (a-b) × (c-b).
      indices.push(first, first + 2, first + 1);
    };
    for (let i = 0; i < 12; i++) {
      const a = point(0, i),
        b = point(0, i + 1),
        c = point(1, i),
        d = point(1, i + 1);
      triangle(a, c, b);
      triangle(b, c, d);
      triangle(c, [0.03, 1, -0.04], d);
      triangle(a, b, [0, 0, 0]);
    }
    const data = new VertexData();
    data.positions = positions;
    data.indices = indices;
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    data.normals = normals;
    data.uvs = projectDetailUVs(positions);
    data.applyToMesh(this.load);
    this.load.parent = rig.bucket;
    this.load.position.set(0, -0.8, -0.28);
    this.grains = MeshBuilder.CreatePolyhedron(
      rig.root.name + '_soil_grains',
      { type: 1, size: 0.065 },
      scene
    );
    this.grains.parent = rig.root.parent;
    this.grains.thinInstanceSetBuffer('matrix', new Float32Array(12 * 16), 16, false);
    this.debris = MeshBuilder.CreatePolyhedron(
      rig.root.name + '_cut_clods',
      { type: 1, size: 0.045 },
      scene
    );
    this.debris.parent = rig.root.parent;
    this.debris.thinInstanceSetBuffer('matrix', new Float32Array(24 * 16), 16, false);
    for (const mesh of [this.load, this.grains, this.debris]) {
      mesh.material = this.soil;
      mesh.isPickable = mesh.checkCollisions = false;
      mesh.receiveShadows = true;
      mesh.metadata = { decorative: true, bucketSoil: true };
    }
    this.load.setEnabled(false);
    this.grains.setEnabled(false);
    this.debris.setEnabled(false);
  }
  update(motion: BucketMotion, volume: number, cut?: ScoopContact) {
    const accepted = Number.isFinite(volume) && volume > 0;
    const size = accepted ? Math.min(1, Math.cbrt(volume / 0.7)) : 0;
    this.load.setEnabled(accepted && motion.load > 0.015);
    const height = 0.38 * size * motion.load;
    this.load.scaling.set(1.05 * size, height, 0.62 * size);
    // The mound base stays seated as measured volume and load diminish.
    this.load.position.y = -0.8;
    const cutting =
      !!cut && accepted && motion.stage === 'lift' && motion.load > 0 && motion.load < 1;
    this.debris.setEnabled(cutting);
    if (cutting && cut) {
      for (let i = 0; i < 24; i++) {
        const p = backhoeDebris(cut, motion.load, i);
        this.debris.thinInstanceSetMatrixAt(i, Matrix.Translation(p.x, p.y, p.z), false);
      }
      this.debris.thinInstanceBufferUpdated('matrix');
      this.debris.thinInstanceRefreshBoundingInfo(true);
    }
    const pouring = accepted && motion.stage === 'unload' && motion.unload > 0 && motion.unload < 1;
    this.grains.setEnabled(pouring);
    if (!pouring) return;
    // Short deterministic shower into the rear hopper. Mars gravity, 12 instances,
    // and a bounded lifetime; it never becomes loose terrain or collectible rubble.
    const bucket = this.rig.bucket;
    bucket.computeWorldMatrix(true);
    const inverse = this.rig.root.parent!.getWorldMatrix().clone().invert();
    const lip = Vector3.TransformCoordinates(
      new Vector3(0, -0.77, -0.82),
      bucket.getWorldMatrix().multiply(inverse)
    );
    const gravity = Vector3.TransformNormal(new Vector3(0, -3.71, 0), inverse);
    for (let i = 0; i < 12; i++) {
      const point = backhoeGrain(lip, (motion.unload + i / 12) % 1, i, gravity);
      const matrix = Matrix.Translation(point.x, point.y, point.z);
      this.grains.thinInstanceSetMatrixAt(i, matrix, false);
    }
    this.grains.thinInstanceBufferUpdated('matrix');
    this.grains.thinInstanceRefreshBoundingInfo(true);
  }
  clear() {
    this.load.setEnabled(false);
    this.grains.setEnabled(false);
    this.debris.setEnabled(false);
  }
  pause() {
    this.grains.setEnabled(false);
    this.debris.setEnabled(false);
  }
  dispose() {
    this.load.dispose();
    this.grains.dispose();
    this.debris.dispose();
    this.soil.dispose();
  }
}
