import {
  InstancedMesh,
  Mesh,
  Vector3,
  type AbstractMesh,
  type Matrix,
  type Plane,
  type Geometry,
  type Scene,
} from '@babylonjs/core';

// Grid cells are a CPU visibility index. Compact visible cells into a single
// GPU buffer per source, so crossing a grid edge never adds draw calls.
interface Cell {
  center: Vector3;
  frame: number;
  side: number;
}

export interface DistrictSite {
  cell?: Cell;
  inside?: boolean;
}

function side(planes: readonly Plane[], center: Vector3, radius: number) {
  let result = 1;
  for (const plane of planes) {
    const distance = plane.dotCoordinate(center);
    if (distance < -radius) return -1;
    if (distance < radius) result = 0;
  }
  return result;
}

class Stream {
  private buffer = new Float32Array(16 * 8);
  private slots: AbstractMesh[] = [];
  private versions: number[] = [];
  private dirty = false;
  private resize = true;
  count = 0;
  readonly draw: Mesh;
  constructor(
    readonly source: Mesh,
    geometry: Geometry
  ) {
    const draw = (this.draw = new Mesh('district/' + source.name, source.getScene()));
    // Thin instance attributes are geometry buffers. A private copy prevents
    // overwriting world0..3 on the ordinary shadow and reflection instances.
    geometry.applyToMesh(draw);
    draw.makeGeometryUnique();
    draw.material = source.material;
    draw.renderingGroupId = source.renderingGroupId;
    draw.receiveShadows = source.receiveShadows;
    draw.useVertexColors = source.useVertexColors;
    draw.hasVertexAlpha = source.hasVertexAlpha;
    draw.isVisible = draw.isPickable = draw.checkCollisions = false;
    draw.metadata = { districtBatch: true };
    draw.alwaysSelectAsActiveMesh = true;
    draw.doNotSyncBoundingInfo = true;
    draw.freezeWorldMatrix();
  }

  add(mesh: AbstractMesh, matrix: Matrix) {
    const index = this.count++;
    if (this.slots[index] === mesh && this.versions[index] === matrix.updateFlag) return;
    if (index * 16 === this.buffer.length) {
      const next = new Float32Array(this.buffer.length * 2);
      next.set(this.buffer);
      this.buffer = next;
      this.resize = true;
    }
    this.slots[index] = mesh;
    this.versions[index] = matrix.updateFlag;
    matrix.copyToArray(this.buffer, index * 16);
    this.dirty = true;
  }

  commit() {
    this.slots.length = this.count;
    this.draw.isVisible = this.count > 0;
    if (this.count && this.resize) {
      this.draw.thinInstanceSetBuffer('matrix', this.buffer, 16, false);
      this.resize = this.dirty = false;
    }
    // Babylon limits incremental uploads to the currently active prefix.
    this.draw.thinInstanceCount = this.count;
    if (this.dirty) {
      this.draw.thinInstanceBufferUpdated('matrix');
      this.dirty = false;
    }
  }
}

export class DistrictBatches {
  private cells = new Map<string, Cell>();
  private streams = new Map<Mesh, Stream>();
  private members = new WeakMap<AbstractMesh, Stream>();
  private pickups = new WeakMap<AbstractMesh, { lod: Mesh; stream: Stream }>();
  private mask = 0;
  private active = false;
  constructor(private scene: Scene) {}

  register(mesh: AbstractMesh) {
    if (!(mesh instanceof InstancedMesh) || !this.scene.getEngine().getCaps().instancedArrays)
      return;
    const source = mesh.sourceMesh;
    if (
      (!source.name.startsWith('master_') && !mesh.metadata?.machineSignal) ||
      !source.geometry ||
      !source.material ||
      source.subMeshes.length !== 1 ||
      source.material.needAlphaBlendingForMesh(source) ||
      source.material.alpha < 1 ||
      source.hasLODLevels ||
      source.skeleton ||
      source.morphTargetManager ||
      mesh.getWorldMatrix().determinant() <= 0
    )
      return;
    let stream = this.streams.get(source);
    if (!stream) {
      stream = new Stream(source, source.geometry);
      this.streams.set(source, stream);
      source.onDisposeObservable.addOnce(() => {
        this.streams.get(source)?.draw.dispose();
        this.streams.delete(source);
      });
    }
    this.members.set(mesh, stream);
  }

  // Keep Babylon's original near mesh, pick target and per-camera LOD rule.
  // Only compact the distant draw. Its material comes from the pickup.
  registerPickup(mesh: Mesh, lod: Mesh, source: Mesh) {
    if (
      !this.scene.getEngine().getCaps().instancedArrays ||
      !lod.geometry ||
      !lod.material ||
      lod.material.needAlphaBlendingForMesh(lod) ||
      lod.subMeshes.length !== 1 ||
      source.isDisposed()
    )
      return;
    let stream = this.streams.get(source);
    if (!stream) {
      stream = new Stream(source, lod.geometry);
      stream.draw.material = lod.material;
      stream.draw.receiveShadows = lod.receiveShadows;
      stream.draw.sideOrientation = lod.sideOrientation;
      stream.draw.name = 'district/iron_distance';
      this.streams.set(source, stream);
      source.onDisposeObservable.addOnce(() => {
        this.streams.get(source)?.draw.dispose();
        this.streams.delete(source);
      });
    }
    if (stream.draw.material === lod.material) this.pickups.set(mesh, { lod, stream });
  }

  collectPickup(mesh: AbstractMesh, planes: Plane[]) {
    const entry = this.pickups.get(mesh);
    if (
      !entry ||
      !this.active ||
      !this.scene.activeCamera ||
      !mesh.isEnabled() ||
      !mesh.isVisible ||
      mesh.visibility !== 1 ||
      !(mesh.layerMask & this.mask) ||
      mesh.renderOutline ||
      mesh.renderOverlay ||
      mesh.alwaysSelectAsActiveMesh ||
      entry.stream.draw.isDisposed() ||
      entry.lod.material !== entry.stream.draw.material
    )
      return false;
    const matrix = mesh.computeWorldMatrix();
    if (!mesh.isInFrustum(planes)) return true;
    if (mesh.getLOD(this.scene.activeCamera) !== entry.lod) return false;
    entry.stream.add(mesh, matrix);
    return true;
  }

  begin(enabled: boolean) {
    this.active = enabled && !this.scene.customLODSelector;
    this.mask = this.scene.activeCamera?.layerMask ?? 0;
    for (const stream of this.streams.values()) {
      stream.count = 0;
      if (!this.active) stream.draw.isVisible = false;
    }
  }

  // A conservative envelope includes the half diagonal of a 32 m cube
  // and up to 20 m of building extent. Larger buildings use their own bound.
  classify(site: DistrictSite, center: Vector3, radius: number, planes: Plane[], frame: number) {
    if (radius <= 20) {
      let cell = site.cell;
      if (
        !cell ||
        Math.abs(center.x - cell.center.x) > 16 ||
        Math.abs(center.y - cell.center.y) > 16 ||
        Math.abs(center.z - cell.center.z) > 16
      ) {
        const x = Math.floor(center.x / 32),
          y = Math.floor(center.y / 32),
          z = Math.floor(center.z / 32);
        const key = x + ',' + y + ',' + z;
        cell = this.cells.get(key);
        if (!cell) {
          cell = { center: new Vector3(x * 32 + 16, y * 32 + 16, z * 32 + 16), frame: -1, side: 0 };
          if (this.cells.size >= 1024) this.cells.clear();
          this.cells.set(key, cell);
        }
        site.cell = cell;
      }
      if (cell.frame !== frame) {
        cell.frame = frame;
        cell.side = side(planes, cell.center, 48);
      }
      if (cell.side) return cell.side;
    }
    return side(planes, center, radius);
  }

  collect(mesh: AbstractMesh, inside: boolean, planes: Plane[]) {
    if (!this.active) return false;
    const stream = this.members.get(mesh);
    if (
      !stream ||
      stream.source.instances.length < 3 ||
      mesh.renderOutline ||
      mesh.renderOverlay ||
      mesh.actionManager ||
      mesh.alwaysSelectAsActiveMesh ||
      mesh.visibility !== 1
    )
      return false;
    if (!mesh.isVisible || !mesh.isEnabled() || !(mesh.layerMask & this.mask)) return true;
    const matrix = mesh.computeWorldMatrix();
    if (inside || mesh.isInFrustum(planes)) stream.add(mesh, matrix);
    return true;
  }

  finish(data: AbstractMesh[], count: number) {
    for (const stream of this.streams.values()) {
      stream.commit();
      if (stream.count) data[count++] = stream.draw;
    }
    return count;
  }
}
