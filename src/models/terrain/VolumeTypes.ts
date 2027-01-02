export interface VolumePoint {
  x: number;
  y: number;
  z: number;
}

export interface VolumeProtectedColumn {
  x: number;
  z: number;
  radius: number;
  top: number;
  bottom: number;
}

/** Persisted brush coordinates and protected supports are in world space. */
export interface VolumeBrush {
  /** Compacted spoil restores the surface, never the original ore body. */
  backfilled?: true;
  id: string;
  center: VolumePoint;
  radius: number;
  /** Absent on legacy exact primitives; versioned deterministic cut geometry. */
  profile?: 'rough-v1';
  /** A cylinder from center - axis to center + axis. Absent for spherical scoops. */
  axis?: VolumePoint;
  protectedColumns?: VolumeProtectedColumn[];
  /** Planned quarry column: exact compactable vertical cylinder with a graded floor. */
  quarryColumn?: true;
  floorSlope?: { x: number; z: number };
}

/** Disjoint material bodies, expressed in the patch's global metric chart. */
export interface VolumeCutRegion {
  id: string;
  center: VolumePoint;
  radius: number;
}

/** A detached closed body, replayed after a specific cut. Coordinates relative to origin.
 * Falling moves material; it never increments removed-volume or resource credit. */
export interface VolumeSettlement {
  id: string;
  afterCut: number;
  origin: VolumePoint;
  positions: number[];
  indices: number[];
  drop: number;
}

/** Paid regolith is placed after the cuts/falls present at that moment. Later
 * cuts can remove it again; it never recreates already removed mineral. */
export interface VolumeFill {
  id: string;
  afterCut: number;
  afterFall: number;
  brush: VolumeBrush;
  verticalScale: number;
  ceilingY?: number;
  /** Inverse native-height warp for a canonical copy edited from another chart. */
  heightOffsets?: number[];
  /** Rotation of the finite brush tessellation in a canonical chart copy. */
  yaw?: number;
  /** Accepted positive soil only. Persist once so support is not recomputed
   * against a later/foreign edit during cold replay or chart projection. */
  material?: {
    origin: VolumePoint;
    positions: number[];
    indices: number[];
    /** Preserve the kernel's Float32 reconstruction contract, not just its triangles. */
    tolerance?: number;
    mergeFromVert?: number[];
    mergeToVert?: number[];
  };
}

/** A terrain grid sector. Heights are global Y; origin.y is the solid floor. */
export interface VolumePatch {
  key: string;
  origin: VolumePoint;
  width: number;
  depth: number;
  nx: number;
  nz: number;
  heights: number[];
  cuts: VolumeBrush[];
  settlements?: VolumeSettlement[];
  fills?: VolumeFill[];
}

/** Positions are relative to patch.origin; indices use Babylon's winding. */
export interface VolumeMeshData {
  positions: Float32Array;
  indices: Uint32Array;
  volume: number;
}

export interface VolumeCutPreview extends VolumeMeshData {
  removedVolume: number;
  updatedPatch: VolumePatch;
}

/** A rigid presentation of canonical saved air in another terrain chart. */
export interface VolumeVoid {
  patch: VolumePatch;
  origin: VolumePoint;
  angle: number;
  targetHeights?: number[];
}
