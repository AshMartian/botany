/** All prototype distances are metres, time seconds, and water volume cubic metres. */
/** Positions/radii use grid cells; cellSize converts horizontal distances to metres. */
export interface GridPoint {
  x: number;
  z: number;
}
export interface LakeLayout {
  width: number;
  height: number;
  cellSize: number;
  gravity: number;
  lake: GridPoint;
  basin: GridPoint;
  guide: GridPoint[];
  base: { minX: number; maxX: number; minZ: number; maxZ: number; floor: number };
}
export interface LakeStatistics {
  time: number;
  initialVolume: number;
  volume: number;
  volumeError: number;
  lakeVolume: number;
  basinVolume: number;
  lakeLevel: number;
  baseDepth: number;
  maxDepth: number;
  excavatedVolume: number;
  steps: number;
}
export interface LabSnapshot {
  layout: LakeLayout;
  bed: Float32Array;
  depth: Float32Array;
  flowX: Float32Array;
  flowZ: Float32Array;
  stats: LakeStatistics;
  paused: boolean;
  speed: 1 | 2 | 4;
  revision: number;
  workerMs: number;
  slow: boolean;
}
export interface DigCommand extends GridPoint {
  /** Radius in cells, excavation amount in metres. */
  radius: number;
  amount: number;
}
export type LabWorkerCommand = (
  | { type: 'init'; save?: unknown; paused: boolean; requestId?: number }
  | { type: 'dig'; dig: DigCommand }
  | { type: 'pause'; paused: boolean }
  | { type: 'speed'; speed: 1 | 2 | 4 }
  | { type: 'export'; requestId: number }
  | { type: 'reset'; paused: boolean; requestId?: number }
) & { commandId?: number };
export type LabWorkerReply =
  | { type: 'snapshot'; snapshot: LabSnapshot; replyTo?: number; processedCommands?: number }
  | { type: 'save'; requestId: number; save: unknown }
  | { type: 'error'; message: string; requestId?: number; processedCommands?: number };

export interface LabViewCallbacks {
  dig: (dig: DigCommand) => void;
  pause: (paused: boolean) => void;
  speed: (speed: 1 | 2 | 4) => void;
  save: () => Promise<void>;
  reload: () => Promise<void>;
  reset: () => Promise<void>;
}
export interface LabView {
  update: (snapshot: LabSnapshot) => void;
  status: (message: string, error?: boolean) => void;
  dispose: () => void;
}
