import type { Vector3 } from '@babylonjs/core';
import type TerrainManager from '@/models/terrain/TerrainManager';
import type { TerrainChart } from '@/models/terrain/PlanetTopology';

export interface PreparedFlightTerrain {
  readonly address: Readonly<{ x: number; y: number; z: number }>;
  readonly chart: TerrainChart;
  /** Exact native grid in metres along this region's chart. Missing tops stay null. */
  heightAtOffset(dx: number, dz: number): number | null;
  /** Synchronous terrain/origin swap. Rebase flight/camera/buildings in the same tick. */
  commit(): { previousOrigin: Vector3; previousChart: TerrainChart; origin: Vector3 };
  dispose(): void;
}

/** Never calls PlayerSpawner, grounds an avatar, writes its save or pauses flight.
 * Cancellation leaves the current origin and visible terrain intact. Native jobs
 * already in flight stay hidden and are retired by the manager when they finish. */
export async function preparePioneerFlightTerrain(
  manager: Pick<TerrainManager, 'prepareFlightRegion'>,
  address: { x: number; y?: number; z: number },
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<PreparedFlightTerrain> {
  const timeoutMs = options.timeoutMs ?? 15000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0)
    throw new RangeError('Invalid terrain timeout');
  const controller = new AbortController();
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  const failure = new Promise<never>((_, reject) => {
    abort = () => {
      controller.abort();
      reject(
        Object.assign(new Error('Flight terrain preparation canceled'), { name: 'AbortError' })
      );
    };
    options.signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => {
      controller.abort();
      reject(
        Object.assign(new Error('Flight terrain preparation timed out'), { name: 'TimeoutError' })
      );
    }, timeoutMs);
    if (options.signal?.aborted) abort();
  });
  let nativeWork: Promise<PreparedFlightTerrain>;
  try {
    nativeWork = manager.prepareFlightRegion(address, controller.signal);
  } catch (error) {
    nativeWork = Promise.reject(error);
  }
  const work = nativeWork.then((region) => {
    if (settled || controller.signal.aborted) {
      region.dispose();
      throw Object.assign(new Error('Flight terrain preparation canceled'), { name: 'AbortError' });
    }
    return region;
  });
  try {
    return await Promise.race([work, failure]);
  } finally {
    settled = true;
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
