import {
  Mesh,
  VertexData,
  VertexBuffer,
  StandardMaterial,
  Color3,
  Vector3,
  type Scene,
  type TransformNode,
} from '@babylonjs/core';
/** Smooth physical walking surface follows the stair treads. Closed, two-sided
 * triangles serve both Babylon ellipsoid movement and the player's foot rays. */
export function createPioneerStairs(scene: Scene, parent: TransformNode) {
  const mesh = new Mesh('pioneer-walkable-stair', scene);
  const positions = [
    -0.63, 2.05, 0.4, 0.63, 2.05, 0.4, -0.63, 2.05, 1.3, 0.63, 2.05, 1.3, -0.63, 0.07, 4.9, 0.63,
    0.07, 4.9, -0.63, -0.08, 6.8, 0.63, -0.08, 6.8,
  ];
  const indices: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3, a + 1, a + 2, a, a + 3, a + 2, a + 1);
  }
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.normals = [];
  function supportNormals() {
    const normals: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.max(0, i - 1) * 6,
        b = Math.min(3, i + 1) * 6;
      const normal = new Vector3(
        0,
        positions[b + 2] - positions[a + 2],
        positions[a + 1] - positions[b + 1]
      ).normalize();
      normals.push(normal.x, normal.y, normal.z, normal.x, normal.y, normal.z);
    }
    return normals;
  }
  data.normals = supportNormals();
  data.applyToMesh(mesh, true);
  const extension = new Mesh('pioneer-ground-ramp', scene);
  const d = new VertexData();
  d.positions = positions.slice(12);
  d.indices = [0, 2, 1, 1, 2, 3];
  d.normals = [];
  VertexData.ComputeNormals(d.positions, d.indices, d.normals);
  d.applyToMesh(extension, true);
  extension.parent = parent;
  extension.isPickable = false;
  const material = new StandardMaterial('Pioneer ramp grip', scene);
  material.diffuseColor = Color3.FromHexString('#89939d');
  material.emissiveColor = Color3.FromHexString('#252c32');
  material.backFaceCulling = false;
  extension.material = material;
  mesh.parent = parent;
  mesh.isVisible = false;
  mesh.isPickable = true;
  mesh.checkCollisions = true;
  mesh.metadata = { pioneerStair: true };
  return {
    mesh,
    conformGround(sample: (x: number, z: number) => number | null) {
      parent.computeWorldMatrix(true);
      const end = Vector3.TransformCoordinates(new Vector3(0, 0, 6.8), parent.getWorldMatrix());
      const ground = sample(end.x, end.z);
      if (ground === null) return;
      const y = ground - parent.absolutePosition.y + 0.025;
      if (Math.abs(positions[19] - y) > 0.001) {
        positions[19] = positions[22] = y;
        mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
        mesh.updateVerticesData(VertexBuffer.NormalKind, supportNormals());
        mesh.refreshBoundingInfo();
        extension.updateVerticesData(VertexBuffer.PositionKind, positions.slice(12));
        extension.refreshBoundingInfo();
      }
      mesh.computeWorldMatrix(true);
    },
    setDeployed(on: boolean) {
      mesh.checkCollisions = on;
      mesh.setEnabled(on);
      extension.setEnabled(on);
    },
    dispose() {
      mesh.dispose();
      extension.dispose();
      material.dispose();
    },
  };
}
