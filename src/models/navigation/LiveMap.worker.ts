import { terrainStyleDiagnostics } from '@/models/terrain/TerrainSurfaceStyle';
import { renderLiveMap } from './LiveMapRaster';
import {
  applyLiveMapOverviewBatch,
  beginLiveMapOverview,
  type LiveMapOverviewAccumulator,
} from './LiveMapOverviewAccumulator';
import type { LiveMapJob, LiveMapOverview, LiveMapTile } from './LiveMapTypes';
const scope = self as unknown as {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage: (value: unknown, transfer?: Transferable[]) => void;
};
let overview: LiveMapOverview | null = null;
let accumulator: LiveMapOverviewAccumulator | null = null;
const reply = (id: number, tile: LiveMapTile) =>
  scope.postMessage({ id, tile, style: terrainStyleDiagnostics() }, [
    tile.rgba.buffer,
    tile.heights.buffer,
    ...(tile.unavailable ? [tile.unavailable.buffer] : []),
  ]);
let lastStyle = '';
const yieldWorker = async () => {
  const style = terrainStyleDiagnostics(),
    signature = JSON.stringify(style);
  if (signature !== lastStyle) {
    lastStyle = signature;
    scope.postMessage({ kind: 'style-memory', style });
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
};
scope.onmessage = (event) => {
  const message = event.data,
    id: number = message.id;
  if (message.kind === 'overview') {
    overview = message.overview;
    return;
  }
  const execute = async () => {
    if (message.kind === 'render')
      return reply(id, await renderLiveMap(message.job as LiveMapJob, overview, yieldWorker));
    if (message.kind === 'stream-start') {
      if (message.reuse && accumulator?.job.key !== message.job.key)
        throw new Error('Retained map bake unavailable');
      if (!message.reuse || accumulator?.job.key !== message.job.key)
        accumulator = await beginLiveMapOverview(message.job, overview, yieldWorker);
      else {
        accumulator!.job = message.job;
        accumulator!.tile.revision = message.job.revision;
      }
      scope.postMessage({ id, ack: true, style: terrainStyleDiagnostics() });
      return;
    }
    if (message.kind === 'stream-batch' && accumulator) {
      await applyLiveMapOverviewBatch(accumulator, message.patches, overview, yieldWorker);
      scope.postMessage({ id, ack: true, style: terrainStyleDiagnostics() });
      return;
    }
    if (message.kind === 'stream-finish' && accumulator) {
      const tile = {
        ...accumulator.tile,
        rgba: accumulator.tile.rgba.slice(),
        heights: accumulator.tile.heights.slice(),
        unavailable: accumulator.tile.unavailable?.slice(),
      };
      reply(id, tile);
      return;
    }
    throw new Error('Invalid map worker transaction');
  };
  void execute().catch((error: Error) => {
    accumulator = null;
    scope.postMessage({ id, error: { name: error.name, message: error.message } });
  });
};
