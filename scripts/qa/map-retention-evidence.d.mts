export interface RenderedMapTile {
  key?: string;
  bounds: { x: number; z: number; width: number; height: number };
  width: number;
  height: number;
  opacity: number;
  stale?: boolean;
}
export interface ReferenceAnchor {
  x: number;
  z: number;
  density: number;
}
export function densityAt(draw: RenderedMapTile): number;
export function retainedCoverage(
  draws: RenderedMapTile[],
  point: { x: number; z: number },
  minimumDensity: number
): number;
export function referenceAnchors(
  draws: RenderedMapTile[],
  center: { x: number; z: number },
  spacing: number
): ReferenceAnchor[];
export function retentionFailures(
  draws: RenderedMapTile[],
  anchors: ReferenceAnchor[]
): Array<ReferenceAnchor & { coverage: number }>;
