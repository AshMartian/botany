import type { TerrainChart } from '@/models/terrain/PlanetTopology';

/** Coordinates/heights are existing game units, not a recovered physical Mars datum. */
export interface LiveMapRect {
  x: number;
  z: number;
  width: number;
  height: number;
}
export interface LiveMapRequest {
  chart: TerrainChart;
  /** Raster LOD -4..8 (8..32768 world units); explicit cap tiles keep LOD0..8. Source grids stay128 units. */
  x: number;
  z: number;
  lod: number;
  pixels?: 64 | 128 | 256;
  paint?: boolean;
  /** Explicit hypothetical height-threshold preview, never actual hydrology. */
  seaLevel?: number;
}
export interface LiveMapOverviewRequest {
  width?: number;
  height?: number;
  paint?: boolean;
  seaLevel?: number;
}
export interface LiveMapTile {
  key: string;
  chart: TerrainChart;
  x: number;
  z: number;
  lod: number;
  width: number;
  height: number;
  bounds: LiveMapRect;
  revision: number;
  rgba: Uint8ClampedArray;
  heights: Float32Array;
  /** Explicit absent/unverified native tops. Heights stay NaN; never a cave-floor estimate. */
  unavailable?: Uint8Array;
  coverage: { native: number; overview: number; missing: number };
  waterMode: 'none' | 'sea-preview';
}
export interface LiveMapOverview {
  width: number;
  height: number;
  values?: Uint16Array;
  rgba?: Uint8ClampedArray;
}
export interface LiveMapNativeTile {
  chart: TerrainChart;
  x: number;
  z: number;
  resolution: number;
  /** Snapshot of native gameplay grid, main vertices first; never transfer authority buffers. */
  positions?: Float32Array;
  /** Two bits per grid cell: original first/second top triangle is still present. */
  surfaceMask?: Uint8Array;
  /** Detached actual replacement mesh triangles: tile-local XZ, absolute native Y. */
  excavationTriangles?: Float32Array;
  /** RAW decode and grid construction occur in the raster worker. */
  raw?: ArrayBuffer;
  baseGrid?: Float32Array;
  source: 'live' | 'raw' | 'cap' | 'saved';
}
export interface LiveMapEditPatch {
  baseGrid?: Float32Array;
  chart: TerrainChart;
  x: number;
  z: number;
  resolution: number;
  vertices: { x: number; z: number; height: number }[];
  splats: { idx: number; r: number; g: number }[];
}
export interface LiveMapSource {
  runtime?(): { nativeCaps: boolean; interpolation: 'bilinear' | 'triangle' };
  overview(signal: AbortSignal): Promise<LiveMapOverview | null>;
  native(
    chart: TerrainChart,
    x: number,
    z: number,
    signal: AbortSignal
  ): Promise<LiveMapNativeTile | null>;
  edits(
    signal: AbortSignal,
    query?: { chart: TerrainChart; bounds: LiveMapRect; geographic: boolean; maxBytes: number }
  ): Promise<readonly LiveMapEditPatch[]>;
  editBatches?(
    signal: AbortSignal,
    options: { maxBytes: number }
  ): AsyncIterable<readonly LiveMapEditPatch[]>;
  subscribe?(listener: (chart: TerrainChart, rect: LiveMapRect) => void): () => void;
  /** Cheap loaded-grid revision check before serving a cached presentation. */
  sync?(): void;
  invalidationDiagnostics?(): {
    snapshotBytes: number;
    maxSnapshotBytes: number;
    snapshotEntries: number;
    snapshotFallbacks: number;
  };
  polarSpent?(maxBytes: number): Readonly<Record<string, number>>;
  dispose?(): void;
}
export interface LiveMapChange {
  chart: TerrainChart;
  rect: LiveMapRect;
  revision: number;
}
export interface LiveMapJob {
  nativeCaps?: boolean;
  interpolation?: 'bilinear' | 'triangle';
  key: string;
  chart: TerrainChart;
  x: number;
  z: number;
  lod: number;
  width: number;
  height: number;
  bounds: LiveMapRect;
  revision: number;
  paint: boolean;
  seaLevel?: number;
  geographic: boolean;
  native: LiveMapNativeTile[];
  edits: readonly LiveMapEditPatch[];
  polarSpent?: Readonly<Record<string, number>>;
}
