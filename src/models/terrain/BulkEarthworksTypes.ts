export type EarthworkMode = 'flatten' | 'raise' | 'lower';
export interface EarthworkPoint {
  x: number;
  z: number;
}
export interface EarthworkRequest {
  points: readonly EarthworkPoint[];
  mode: EarthworkMode;
  delta?: number;
  target?: number;
  player: EarthworkPoint;
  useStorage: boolean;
}
export interface EarthworkMetrics {
  cutVolume: number;
  fillVolume: number;
  netVolume: number;
  regolithNeeded: number;
  regolithYield: number;
  remainderBefore: number;
  remainderAfter: number;
  storageHeadroom: number;
  packHeadroom: number;
  changedVertices: number;
}
export interface EarthworkQuote extends EarthworkMetrics {
  readonly id: string;
  readonly request: EarthworkRequest;
}
export interface EarthworkPreview extends EarthworkMetrics {
  ok: boolean;
  message: string;
  quote: EarthworkQuote | null;
}
export interface EarthworkResult extends EarthworkMetrics {
  ok: boolean;
  message: string;
  quoteId: string;
  pending?: boolean;
}
export interface EarthworkRecovery {
  ok: boolean;
  message: string;
  recovered: number;
}
