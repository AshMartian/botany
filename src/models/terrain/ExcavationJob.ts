import type { ExcavationState, SavedVolumePatch } from './ExcavationState';
import type {
  VolumeBrush,
  VolumeCutRegion,
  VolumeVoid,
  VolumeMeshData,
  VolumeProtectedColumn,
} from './VolumeTypes';
import type { applyExcavation } from './ExcavationOperations';
import type { TerrainWorkTimings } from './TerrainWork';
export type ExcavationJob =
  | import('./ExcavationView').ViewJob
  | { kind: 'fill'; state: ExcavationState; targets: import('./ExcavationFill').FillTarget[] }
  | {
      kind: 'cut';
      state: ExcavationState;
      patches: SavedVolumePatch[];
      brush: VolumeBrush;
      manual: boolean;
      columns?: (VolumeProtectedColumn & { id: string })[];
      regions: VolumeCutRegion[];
      voids: Record<string, VolumeVoid[]>;
    }
  | { kind: 'support'; state: ExcavationState; seeds: string[]; id: string }
  | { kind: 'meshes'; patches: SavedVolumePatch[]; voids: Record<string, VolumeVoid[]> };
export interface ExcavationJobValues {
  fill: ReturnType<typeof import('./ExcavationFill').prepareExcavationFill>;
  view: import('./ExcavationView').ViewResult;
  cut: ReturnType<typeof applyExcavation> & { rootVolumes?: Record<string, number> };
  support: ExcavationState;
  meshes: Record<string, VolumeMeshData>;
}
export type ExcavationJobValue<J extends ExcavationJob> = ExcavationJobValues[J['kind']];
export type ExcavationJobReply = {
  id: number;
  value?: ExcavationJobValues[keyof ExcavationJobValues];
  error?: string;
  refused?: boolean;
  /** Retire a trapped kernel; no prepared result or authoritative state was accepted. */
  fatal?: boolean;
  elapsedMs?: number;
  timings?: TerrainWorkTimings;
};
