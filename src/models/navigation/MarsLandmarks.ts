import catalog from './mars-landmarks.json';
import {
  fromGeographicDegrees,
  type PlanetPoint,
} from '@/models/terrain/PlanetTopology';

export interface MarsLandmark {
  readonly id: number;
  readonly name: string;
  readonly latitude: number;
  /** East-positive degrees, normalized to [-180,180). */
  readonly longitude: number;
  readonly diameterKm: number;
  readonly kindCode: string;
  readonly kind: string;
  readonly source: string;
}

export interface MarsLandmarkCatalog {
  readonly schemaVersion: 1;
  readonly provenance: {
    readonly path: string;
    readonly sha256: string;
    readonly legacyLayers: readonly string[];
    readonly coordinates: string;
    readonly diameter: string;
    readonly scope: string;
  };
  readonly features: readonly MarsLandmark[];
}

/** Static factual data; no save, terrain or network work is performed. */
export const marsLandmarks: readonly MarsLandmark[] = catalog.features;
export const marsLandmarkProvenance = catalog.provenance;

/** The recovered raster starts at physical ±180°, not Greenwich. */
export function landmarkPoint(feature: Pick<MarsLandmark, 'latitude' | 'longitude'>): PlanetPoint {
  return fromGeographicDegrees(feature);
}
