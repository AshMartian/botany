import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import {
  PLANET_WIDTH,
  PLANET_HEIGHT,
  chartAt,
  normalizeGeographic,
  projectTerrain,
  unprojectTerrain,
  type TerrainChart,
} from './PlanetTopology';

export default class WorldManager {
  static readonly WORLD_WIDTH = PLANET_WIDTH;
  static readonly WORLD_HEIGHT = PLANET_HEIGHT;
  static readonly chunkSize = 128;
  static readonly DEBUG_COORDINATES = true;
  private static globalPlayerPosition = new Vector3(PLANET_WIDTH / 2, 0, PLANET_HEIGHT / 2);
  private static chart: TerrainChart = 'raster';
  private static terrainOrigin = { x: PLANET_WIDTH / 2, z: PLANET_HEIGHT / 2 };
  static get terrainChart(): TerrainChart {
    return this.chart;
  }
  static getSpatialOrigin(): { x: number; z: number; chart: TerrainChart } {
    return { x: this.globalPlayerPosition.x, z: this.globalPlayerPosition.z, chart: this.chart };
  }
  static getTerrainOrigin(): { x: number; z: number } {
    return { ...this.terrainOrigin };
  }
  static setGlobalPlayerPosition(position: Vector3, chartOverride?: TerrainChart): void {
    if (![position?.x, position?.y, position?.z].every(Number.isFinite)) return;
    const p = normalizeGeographic(position);
    this.globalPlayerPosition = new Vector3(p.x, position.y, p.z);
    this.chart = chartOverride ?? chartAt(p);
    this.terrainOrigin = projectTerrain(p, this.chart);
  }
  static getGlobalPlayerPosition(): Vector3 {
    return this.globalPlayerPosition.clone();
  }
  /** Internal regular-grid address, distinct from a geographic atlas coordinate. */
  static toTerrain(position: Vector3): Vector3 {
    return new Vector3(
      position.x + this.terrainOrigin.x,
      position.y,
      position.z + this.terrainOrigin.z
    );
  }
  static terrainToEngine(position: Vector3): Vector3 {
    return new Vector3(
      position.x - this.terrainOrigin.x,
      position.y,
      position.z - this.terrainOrigin.z
    );
  }
  static terrainToGlobal(point: { x: number; z: number }): { x: number; z: number } {
    return unprojectTerrain(point, this.chart);
  }
  static toGlobal(position: Vector3): Vector3 {
    if (![position?.x, position?.y, position?.z].every(Number.isFinite))
      return this.getGlobalPlayerPosition();
    const p = unprojectTerrain(this.toTerrain(position), this.chart);
    return new Vector3(p.x, position.y, p.z);
  }
  static toEngine(position: Vector3): Vector3 {
    if (![position?.x, position?.y, position?.z].every(Number.isFinite)) return Vector3.Zero();
    const p = projectTerrain(position, this.chart);
    // The local copy of a longitude-wrapped raster point nearest this origin.
    if (this.chart === 'raster')
      p.x += Math.round((this.terrainOrigin.x - p.x) / PLANET_WIDTH) * PLANET_WIDTH;
    return this.terrainToEngine(new Vector3(p.x, position.y, p.z));
  }
  static getChunkCoordinates(point: Vector3): { x: number; y: number } {
    const p = projectTerrain(point, this.chart);
    return { x: Math.floor(p.x / this.chunkSize), y: Math.floor(p.z / this.chunkSize) };
  }
  static persistenceKey(chunkKey: string): string {
    if (this.chart !== 'raster') return `cap-aeqd-v1:${this.chart}:${chunkKey}`;
    const [x, z] = chunkKey.split('_').map(Number);
    return `${((x % 144) + 144) % 144}_${z}`;
  }
  static initialize(position: Vector3): void {
    this.setGlobalPlayerPosition(position);
  }
  static toVirtual(position: Vector3): Vector3 {
    return this.toGlobal(position);
  }
}
