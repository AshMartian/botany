import { Mesh, Vector3, VertexData, type Scene } from '@babylonjs/core';

// Sweep profiles along the sampled grade. Adjacent panels share their end
// coordinates, including on the inside and outside of each turn.
export class Surface {
  positions: number[] = [];
  indices: number[] = [];
  uv: number[] = [];
  triangle(a: Vector3, b: Vector3, c: Vector3) {
    const i = this.positions.length / 3;
    for (const p of [a, b, c]) this.positions.push(p.x, p.y, p.z);
    this.uv.push(0.5, 0.5, 1, 0, 1, 1);
    this.indices.push(i, i + 1, i + 2);
  }
  quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3) {
    const i = this.positions.length / 3;
    for (const p of [a, b, c, d]) this.positions.push(p.x, p.y, p.z);
    this.uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  mesh(scene: Scene, name: string) {
    const mesh = new Mesh(name, scene),
      data = new VertexData();
    data.positions = this.positions;
    data.indices = this.indices;
    data.uvs = this.uv;
    data.normals = [];
    VertexData.ComputeNormals(this.positions, this.indices, data.normals);
    data.applyToMesh(mesh);
    return mesh;
  }
}
