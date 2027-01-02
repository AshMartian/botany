import {
  AbstractMesh,
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { ProductionUnit } from '@/models/machines/Production';
import { TERR_C_UNLOAD_SECONDS } from '@/models/machines/TerrCLocal';
import { detailSurface, projectDetailUVs } from '@/models/scene/SurfaceMaterials';
import { buildTerrCHopperGate, buildTerrCReceiver } from '@/models/building/TerrCHopperRig';

type Batch = {
  amount: number;
  startAmount: number;
  destination: 'home' | 'lift';
  elapsed: number;
  target: number;
  committed: boolean;
};
const clamp = (n: number, max = 1) => Math.max(0, Math.min(max, n));

/** Quantitative hopper and discharge presentation. No inventory or save writes. */
export class TerrCHopperView {
  private fill: Mesh;
  private hinge: TransformNode;
  private gate: AbstractMesh;
  private readonly body: TransformNode;
  private grains: Mesh;
  private soil: PBRMaterial;
  private enamel?: PBRMaterial;
  private ownsGate = false;
  private batch?: Batch;
  private gateOpening = 0;
  private lastElapsed = 0;
  private first = true;
  private disposed = false;
  private onRootDispose = () => this.dispose();
  private homeReceiver?: TransformNode;
  private landingReceiver?: TransformNode;

  constructor(readonly root: TransformNode) {
    const scene = root.getScene();
    this.body = root.getChildTransformNodes(false).find((n) => n.name.endsWith('_crawler')) ?? root;
    this.soil = new PBRMaterial(root.name + '_hopper_soil', scene);
    this.soil.albedoColor = Color3.FromHexString('#79513a').toLinearSpace();
    this.soil.metallic = 0;
    this.soil.roughness = 1;
    detailSurface(this.soil, 'stone');

    this.fill = new Mesh(root.name + '_hopper_fill', scene);
    // Closed rectangular pile, seated on the hopper floor; fourteen triangles.
    const positions: number[] = [],
      indices: number[] = [];
    const top = [
      new Vector3(-0.56, 0.67, -0.36),
      new Vector3(0.56, 0.72, -0.36),
      new Vector3(0.56, 0.64, 0.36),
      new Vector3(-0.56, 0.7, 0.36),
    ];
    const bottom = top.map((p) => new Vector3(p.x, 0, p.z));
    const triangle = (a: Vector3, b: Vector3, c: Vector3, facing: Vector3) => {
      const first = positions.length / 3;
      positions.push(...a.asArray(), ...b.asArray(), ...c.asArray());
      const normal = Vector3.Cross(a.subtract(b), c.subtract(b));
      indices.push(
        first,
        first + (Vector3.Dot(normal, facing) < 0 ? 2 : 1),
        first + (Vector3.Dot(normal, facing) < 0 ? 1 : 2)
      );
    };
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      triangle(top[i], top[next], new Vector3(0.08, 1, -0.035), Vector3.Up());
      const facing = new Vector3((top[i].x + top[next].x) / 2, 0, (top[i].z + top[next].z) / 2);
      triangle(bottom[i], top[i], top[next], facing);
      triangle(bottom[i], top[next], bottom[next], facing);
    }
    triangle(bottom[0], bottom[2], bottom[1], Vector3.Down());
    triangle(bottom[0], bottom[3], bottom[2], Vector3.Down());
    const data = new VertexData(),
      normals: number[] = [];
    data.positions = positions;
    data.indices = indices;
    VertexData.ComputeNormals(positions, indices, normals);
    data.normals = normals;
    data.uvs = projectDetailUVs(positions);
    data.applyToMesh(this.fill);
    this.fill.parent = this.body;
    this.fill.position.set(0.15, 1.1, -1.3);
    this.fill.material = this.soil;

    const existing = root
      .getDescendants(false)
      .find(
        (n): n is TransformNode =>
          n instanceof TransformNode && n.name.endsWith('_hopper_gate_hinge')
      );
    if (existing && existing.getChildMeshes(true).length) this.hinge = existing;
    else {
      this.enamel = new PBRMaterial(root.name + '_hopper_enamel', scene);
      this.enamel.albedoColor = Color3.FromHexString('#ed702b').toLinearSpace();
      this.enamel.metallic = 0.35;
      this.enamel.roughness = 0.7;
      detailSurface(this.enamel, 'casting');
      this.hinge = buildTerrCHopperGate(this.body, root.name, this.enamel);
      this.ownsGate = true;
    }
    // A template's instanced gate and material belong to the model cache.
    this.gate = this.hinge.getChildMeshes(true)[0];
    this.grains = MeshBuilder.CreatePolyhedron(
      root.name + '_hopper_grains',
      { type: 1, size: 0.04 },
      scene
    );
    this.grains.parent = this.body;
    this.grains.material = this.soil;
    this.grains.thinInstanceSetBuffer('matrix', new Float32Array(24 * 16), 16, false);
    for (const mesh of [this.fill, this.gate, this.grains]) {
      mesh.isPickable = mesh.checkCollisions = false;
      if (mesh !== this.gate || this.ownsGate) mesh.receiveShadows = true;
      mesh.metadata = { decorative: true, terrCHopper: true };
    }
    this.fill.setEnabled(false);
    this.grains.setEnabled(false);
    this.setHomeReceiver(
      root.position,
      root.rotationQuaternion ?? Quaternion.FromEulerVector(root.rotation)
    );
    root.onDisposeObservable.addOnce(this.onRootDispose);
  }

  private receiver(kind: 'home' | 'landing', position: Vector3, rotation: Quaternion) {
    if (this.disposed) return;
    let receiver = kind === 'home' ? this.homeReceiver : this.landingReceiver;
    if (!receiver) {
      receiver = new TransformNode(this.root.name + '_' + kind + '_dock', this.root.getScene());
      buildTerrCReceiver(receiver, receiver.name, this.gate.material ?? this.soil);
      if (kind === 'home') this.homeReceiver = receiver;
      else this.landingReceiver = receiver;
    }
    receiver.position.copyFrom(position);
    receiver.rotationQuaternion = rotation.clone();
  }
  setHomeReceiver(position: Vector3, rotation: Quaternion) {
    this.receiver('home', position, rotation);
  }
  setLandingReceiver(position: Vector3, rotation: Quaternion) {
    this.receiver('landing', position, rotation);
  }

  update(unit: ProductionUnit | undefined, seconds: number, enabled = true) {
    if (this.disposed || this.root.isDisposed()) return;
    const local = unit?.terrC;
    const docking = (local?.stowRemaining ?? 0) > 0;
    const amount = clamp(
      local?.route
        ? Object.values(local.hopper ?? {}).reduce((n, v) => n + v, 0)
        : local?.cargo
          ? 1
          : 0,
      8
    );
    const source = local?.unloading;
    if (source) {
      if (
        !this.batch ||
        this.batch.committed ||
        this.batch.amount !== source.amount ||
        this.batch.destination !== source.destination ||
        source.elapsed < this.lastElapsed
      ) {
        this.batch = {
          amount: source.amount,
          startAmount: amount,
          destination: source.destination,
          elapsed: source.elapsed,
          target: source.elapsed,
          committed: false,
        };
      } else this.batch.target = Math.max(this.batch.target, source.elapsed);
      this.lastElapsed = source.elapsed;
    } else if (!local) this.batch = undefined;
    else if (this.batch && !this.batch.committed) {
      if (amount <= this.batch.startAmount - this.batch.amount) {
        // A committed quantity drop authorizes only the finite remainder of this shower.
        this.batch.target = TERR_C_UNLOAD_SECONDS;
        this.batch.committed = true;
      } else this.batch = undefined; // Recall/replan kept custody: cancel presentation.
    }
    // Departure securing follows an atomic transfer. Never defer its visual tail
    // until travel resumes, or material would pour from the moving crawler.
    if (docking && this.batch?.committed) this.batch = undefined;
    const batch = this.batch;
    const dt = Number.isFinite(seconds) ? clamp(seconds, 4) : 0;
    const spent =
      batch && enabled && !source?.blocked && !docking
        ? Math.min(dt, Math.max(0, batch.target - batch.elapsed))
        : 0;
    if (batch) batch.elapsed += spent;
    const active = !!batch && (!batch.committed || batch.elapsed < TERR_C_UNLOAD_SECONDS - 1e-8);
    const targetGate = active && !source?.blocked && !docking ? 1 : 0;
    if (docking) this.gateOpening = 0;
    else if (this.first) this.gateOpening = enabled ? targetGate : 0;
    else if (enabled)
      this.gateOpening += Math.max(-dt * 4, Math.min(dt * 4, targetGate - this.gateOpening));
    this.first = false;
    this.hinge.rotation.x = this.gateOpening * 1.35;
    const visualAmount = batch
      ? clamp(batch.startAmount - (batch.amount * batch.elapsed) / TERR_C_UNLOAD_SECONDS, 8)
      : amount;
    this.fill.scaling.y = (0.4 * visualAmount) / 8;
    this.fill.setEnabled(visualAmount > 0.001);
    const destination = batch?.destination === 'lift' ? this.landingReceiver : this.homeReceiver;
    const pouring = spent > 1e-9 && this.gateOpening > 0.6 && !!destination;
    this.grains.setEnabled(pouring);
    if (pouring && batch) {
      const world = this.body.computeWorldMatrix(true),
        inverse = world.clone().invert();
      const outlet = new Vector3(0.15, 1.1, -1.83),
        receiver = Vector3.TransformCoordinates(
          Vector3.TransformCoordinates(
            new Vector3(0.15, 0.2, -1.65),
            destination!.computeWorldMatrix(true)
          ),
          inverse
        );
      const drop =
        Vector3.TransformCoordinates(outlet, world).y -
        Vector3.TransformCoordinates(receiver, world).y;
      const flightSeconds = Math.sqrt((2 * Math.max(0.01, drop)) / 3.71);
      // Gravity stays vertical in the world even when Terr-C pitches on a ramp.
      const gravity = Vector3.TransformNormal(new Vector3(0, -3.71, 0), inverse);
      const spreadAxis = Vector3.TransformNormal(
        Vector3.Right(),
        destination!.computeWorldMatrix(true).multiply(inverse)
      );
      for (let i = 0; i < 24; i++) {
        const age = (batch.elapsed / flightSeconds + i / 24) % 1;
        const spread = Math.sin(i * 2.4) * 0.13;
        const bend = 0.5 * flightSeconds * flightSeconds * (age * age - age);
        const matrix = Matrix.Translation(
          outlet.x + (receiver.x - outlet.x + spread * spreadAxis.x) * age + gravity.x * bend,
          outlet.y + (receiver.y - outlet.y + spread * spreadAxis.y) * age + gravity.y * bend,
          outlet.z + (receiver.z - outlet.z + spread * spreadAxis.z) * age + gravity.z * bend
        );
        this.grains.thinInstanceSetMatrixAt(i, matrix, false);
      }
      this.grains.thinInstanceBufferUpdated('matrix');
      this.grains.thinInstanceRefreshBoundingInfo(true);
    }
    this.root.metadata = {
      ...this.root.metadata,
      terrCHopper: {
        amount,
        visualAmount,
        fill: visualAmount / 8,
        gate: this.gateOpening,
        pouring,
        destination: batch?.destination,
        receiverWorld: destination
          ? Vector3.TransformCoordinates(
              new Vector3(0.15, 0.2, -1.65),
              destination.computeWorldMatrix(true)
            ).asArray()
          : undefined,
        elapsed: batch?.elapsed ?? 0,
        phase: !enabled
          ? 'paused'
          : docking
            ? 'docking'
            : source?.blocked
              ? 'blocked'
              : pouring
                ? 'pouring'
                : active
                  ? 'opening'
                  : this.gateOpening > 0
                    ? 'closing'
                    : 'idle',
      },
    };
    if (batch?.committed && batch.elapsed >= TERR_C_UNLOAD_SECONDS - 1e-8) this.batch = undefined;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.root.onDisposeObservable.removeCallback(this.onRootDispose);
    this.fill.dispose();
    if (this.ownsGate) this.gate.dispose();
    else this.hinge.rotation.x = 0;
    this.grains.dispose();
    this.homeReceiver?.dispose();
    this.landingReceiver?.dispose();
    if (this.ownsGate) this.hinge.dispose();
    this.soil.dispose(false, true);
    this.enamel?.dispose(false, true);
    if (this.root.metadata) delete this.root.metadata.terrCHopper;
  }
}
