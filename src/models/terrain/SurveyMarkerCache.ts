import { chartAt as requireChart } from './PlanetTopology';
import {
  worldPosition,
  localPosition,
  type Point2,
  type ResourceFrame,
} from '@/models/machines/Spatial';
import { CELL, survey, surveyLocal, type Quantities } from '@/models/machines/Irrigation';

export interface SurveyMarker {
  key: string;
  x: number;
  y: number | null;
  z: number;
  left: number;
}

/** Keep terrain queries off the camera projection path. Retry streaming/edited ground at 4 Hz. */
export class SurveyMarkerCache {
  readonly points: SurveyMarker[] = [];
  revision = 0;
  private grid = '';
  private nextRefresh = 0;

  clear(): void {
    this.revision++;
    this.points.length = 0;
    this.grid = '';
    this.nextRefresh = 0;
  }

  refresh(
    foot: { x: number; z: number },
    range: number,
    origin: Point2,
    now: number,
    sampleHeight: (x: number, z: number) => { y: number } | null,
    spent: Quantities,
    frame: ResourceFrame = { version: 1, origin },
    seismic = false
  ): boolean {
    const context = { engineOrigin: origin, resourceFrame: frame };
    const center = surveyLocal(foot, spent, context);
    const radius = range >= 2 ? 2 : 1;
    const extent = radius + Number(seismic);
    const grid = `${center.key}:${radius}:${seismic}:${origin.chart ?? 'linear'}:${origin.x}:${origin.z}:${frame.origin.x}:${frame.origin.z}`;
    const moved = grid !== this.grid;
    if (!moved && now < this.nextRefresh) return false;
    this.grid = grid;
    this.nextRefresh = now + 250;
    if (moved) {
      this.points.length = 0;
      for (let row = -extent; row <= extent; row++)
        for (let col = -extent; col <= extent; col++) {
          // Only the four cardinal cells extend past the original square.
          if (Math.max(Math.abs(row), Math.abs(col)) > radius && row && col) continue;
          const lens = survey({ x: center.x + col * CELL, z: center.z + row * CELL }, spent);
          const resourceOrigin: Point2 = origin.chart
            ? { ...frame.origin, chart: requireChart(frame.origin) }
            : frame.origin;
          const local = localPosition(
            worldPosition({ position: { x: lens.x, y: 0, z: lens.z } }, resourceOrigin),
            origin
          );
          this.points.push({
            key: lens.key,
            x: local.x,
            y: null,
            z: local.z,
            left: lens.left,
          });
        }
    }
    let labelsChanged = moved;
    let geometryChanged = moved;
    for (const point of this.points) {
      const y = sampleHeight(point.x, point.z)?.y ?? null;
      if (point.y !== y) geometryChanged = true;
      point.y = y;
      const left = surveyLocal(point, spent, context).left;
      if (point.left !== left) labelsChanged = true;
      point.left = left;
    }
    if (geometryChanged) this.revision++;
    return labelsChanged;
  }
}
