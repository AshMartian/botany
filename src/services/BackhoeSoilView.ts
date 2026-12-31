import { Color3, Matrix, Mesh, MeshBuilder, StandardMaterial, Vector3 } from '@babylonjs/core';
import type { BackhoeRig } from '@/models/building/BackhoeRig';
import type { BucketMotion } from '@/models/terrain/BackhoeMotion';

/** Two lazy, bounded decorative meshes per working bucket. No terrain or inventory writes. */
export class BackhoeSoilView {
  private load: Mesh;
  private grains: Mesh;
  private soil: StandardMaterial;
  constructor(readonly rig: BackhoeRig) {
    const scene = rig.root.getScene();
    this.soil = new StandardMaterial(rig.root.name + '_soil_material', scene);
    this.soil.diffuseColor = new Color3(0.48, 0.24, 0.13);
    this.soil.specularColor = new Color3(0.06, 0.04, 0.025);
    this.load = MeshBuilder.CreateSphere(
      rig.root.name + '_soil_load',
      { diameter: 1, segments: 4 },
      scene
    );
    this.load.parent = rig.bucket;
    this.load.position.set(0, -0.37, 0.13);
    this.grains = MeshBuilder.CreatePolyhedron(
      rig.root.name + '_soil_grains',
      { type: 1, size: 0.065 },
      scene
    );
    this.grains.parent = rig.root.parent;
    this.grains.thinInstanceSetBuffer('matrix', new Float32Array(12 * 16), 16, false);
    for (const mesh of [this.load, this.grains]) {
      mesh.material = this.soil;
      mesh.isPickable = mesh.checkCollisions = false;
      mesh.receiveShadows = true;
      mesh.metadata = { decorative: true, bucketSoil: true };
    }
    this.load.setEnabled(false);
    this.grains.setEnabled(false);
  }
  update(motion: BucketMotion, volume: number) {
    const size = Math.min(1, Math.cbrt(volume / 0.7));
    this.load.setEnabled(motion.load > 0.015);
    this.load.scaling.set(1.05 * size, 0.38 * size * motion.load, 0.82 * size);
    const pouring = motion.stage === 'unload' && motion.unload > 0 && motion.unload < 1;
    this.grains.setEnabled(pouring);
    if (!pouring) return;
    // Short deterministic shower into the rear hopper. Mars gravity, 12 instances,
    // and a bounded lifetime; it never becomes loose terrain or collectible rubble.
    const bucket = this.rig.bucket;
    bucket.computeWorldMatrix(true);
    const inverse = this.rig.root.parent!.getWorldMatrix().clone().invert();
    const lip = Vector3.TransformCoordinates(
      new Vector3(0, -0.2, 0.7),
      bucket.getWorldMatrix().multiply(inverse)
    );
    for (let i = 0; i < 12; i++) {
      const age = ((motion.unload + i / 12) % 1) * 0.9;
      const matrix = Matrix.Identity();
      matrix.setTranslation(
        new Vector3(
          lip.x + Math.sin(i * 2.4) * 0.19,
          Math.max(1.1, lip.y - (3.71 * age * age) / 2),
          lip.z + Math.cos(i * 1.7) * 0.14
        )
      );
      this.grains.thinInstanceSetMatrixAt(i, matrix, false);
    }
    this.grains.thinInstanceBufferUpdated('matrix');
    this.grains.thinInstanceRefreshBoundingInfo(true);
  }
  pause() {
    this.grains.setEnabled(false);
  }
  dispose() {
    this.load.dispose();
    this.grains.dispose();
    this.soil.dispose();
  }
}
