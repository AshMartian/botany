import {
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  TransformNode,
  Vector3,
  type Material,
} from '@babylonjs/core';
const half = 0.99,
  radius = 0.24,
  straight = half * 2,
  arc = Math.PI * radius;
const loop = 2 * (straight + arc);
const wrap = (n: number) => ((n % loop) + loop) % loop;
function trackPoint(distance: number) {
  const s = wrap(distance);
  if (s < straight) return { y: 0.52, z: -half + s, angle: 0 };
  if (s < straight + arc) {
    const a = (s - straight) / radius;
    return { y: 0.28 + Math.cos(a) * radius, z: half + Math.sin(a) * radius, angle: a };
  }
  if (s < 2 * straight + arc) return { y: 0.04, z: half - (s - straight - arc), angle: Math.PI };
  const a = (s - 2 * straight - arc) / radius;
  return { y: 0.28 - Math.cos(a) * radius, z: -half - Math.sin(a) * radius, angle: Math.PI + a };
}
export function poseTerrCTracks(mesh: Mesh, left: number, right: number) {
  for (let side = 0; side < 2; side++)
    for (let i = 0; i < 22; i++) {
      const p = trackPoint((i * loop) / 22 + (side ? right : left));
      mesh.thinInstanceSetMatrixAt(
        side * 22 + i,
        Matrix.Compose(
          Vector3.One(),
          Quaternion.RotationAxis(Vector3.Right(), p.angle),
          new Vector3(side ? 0.9 : -0.9, p.y, p.z)
        ),
        false
      );
    }
  mesh.thinInstanceBufferUpdated('matrix');
  mesh.thinInstanceRefreshBoundingInfo(true);
}
export function buildTerrCTracks(crawler: TransformNode, prefix: string, material: Material) {
  const mesh = MeshBuilder.CreateBox(
    prefix + '_track_belts',
    { width: 0.555, height: 0.08, depth: 0.178 },
    crawler.getScene()
  );
  mesh.parent = crawler;
  mesh.material = material;
  mesh.isPickable = mesh.checkCollisions = false;
  mesh.receiveShadows = true;
  mesh.metadata = { decorative: true, machineMovingPart: true };
  mesh.thinInstanceSetBuffer('matrix', new Float32Array(44 * 16), 16, false);
  poseTerrCTracks(mesh, 0, 0);
  return mesh;
}
/** Track displacement follows measured chassis translation/turn, never wall time. */
export class TerrCTrackMotion {
  private previous?: Vector3;
  private heading = 0;
  private left = 0;
  private right = 0;
  constructor(
    readonly crawler: TransformNode,
    readonly mesh: Mesh
  ) {}
  update() {
    const world = this.crawler.computeWorldMatrix(true),
      at = this.crawler.getAbsolutePosition().clone();
    const forward = Vector3.TransformNormal(Vector3.Forward(), world).normalize();
    const heading = Math.atan2(forward.x, forward.z);
    if (this.previous) {
      const delta = at.subtract(this.previous),
        turn = Math.atan2(Math.sin(heading - this.heading), Math.cos(heading - this.heading));
      // A slow render can contain a full second of a legitimate turn or up to
      // four seconds of bounded travel. Skip only a distant chart/reload warp.
      if (delta.length() < 16) {
        const distance = Vector3.Dot(delta, forward);
        this.left = wrap(this.left + distance + turn * 0.9);
        this.right = wrap(this.right + distance - turn * 0.9);
        if (delta.lengthSquared() > 1e-10 || Math.abs(turn) > 1e-6)
          poseTerrCTracks(this.mesh, this.left, this.right);
      }
    }
    this.previous = at;
    this.heading = heading;
    this.mesh.metadata = { ...this.mesh.metadata, leftTravel: this.left, rightTravel: this.right };
  }
}
