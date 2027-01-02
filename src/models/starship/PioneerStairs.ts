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
      const width = new Vector3(
        positions[i * 6 + 3] - positions[i * 6],
        positions[i * 6 + 4] - positions[i * 6 + 1],
        positions[i * 6 + 5] - positions[i * 6 + 2]
      );
      const along = new Vector3(
        positions[b] - positions[a],
        positions[b + 1] - positions[a + 1],
        positions[b + 2] - positions[a + 2]
      );
      const normal = Vector3.Cross(along, width).normalize();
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
      const inverse = parent.getWorldMatrix().clone().invert();
      const endpoints = [18, 21].map((index) => {
        const end = Vector3.TransformCoordinates(
          new Vector3(positions[index], positions[index + 1], positions[index + 2]),
          parent.getWorldMatrix()
        );
        const ground = sample(end.x, end.z);
        if (ground === null || !Number.isFinite(ground)) return null;
        return Vector3.TransformCoordinates(new Vector3(end.x, ground + 0.025, end.z), inverse);
      });
      if (endpoints.some((point) => point === null)) return;
      if (
        endpoints.some(
          (point, i) =>
            Vector3.DistanceSquared(point!, Vector3.FromArray(positions, 18 + i * 3)) > 0.000001
        )
      ) {
        endpoints.forEach((point, i) => {
          positions[18 + i * 3] = point!.x;
          positions[19 + i * 3] = point!.y;
          positions[20 + i * 3] = point!.z;
        });
        mesh.updateVerticesData(VertexBuffer.PositionKind, positions);
        mesh.updateVerticesData(VertexBuffer.NormalKind, supportNormals());
        mesh.refreshBoundingInfo();
        extension.updateVerticesData(VertexBuffer.PositionKind, positions.slice(12));
        extension.updateVerticesData(VertexBuffer.NormalKind, supportNormals().slice(12));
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
