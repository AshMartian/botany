import { ExcavationRefused } from './ExcavationErrors';
import { initVolumeKernel, buildVolumePatch } from './VolumeKernel';
import { computeExcavation } from './ExcavationCompute';
import { captureTerrainWork } from './TerrainWork';
import type { ExcavationJob } from './ExcavationJob';
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<{ id: number; job: ExcavationJob }>) => void) | null;
  postMessage: (value: unknown, transfer?: Transferable[]) => void;
};
const ready = initVolumeKernel();
scope.onmessage = ({ data: { id, job } }) => {
  void ready
    .then(() => {
      const start = performance.now();
      const { value, timings } = captureTerrainWork(() => computeExcavation(job));
      const transfer: Transferable[] = [];
      if (job.kind === 'meshes')
        for (const mesh of Object.values(
          value as Record<string, ReturnType<typeof buildVolumePatch>>
        ))
          transfer.push(mesh.positions.buffer, mesh.indices.buffer);
      if (job.kind === 'view') {
        // Visit containers only. Never enumerate individual typed-array elements.
        const collect = (item: unknown): void => {
          if (ArrayBuffer.isView(item)) transfer.push(item.buffer as ArrayBuffer);
          else if (item && typeof item === 'object') Object.values(item).forEach(collect);
        };
        collect(value);
      }
      scope.postMessage({ id, value, timings, elapsedMs: performance.now() - start }, transfer);
    })
    .catch((error: unknown) =>
      scope.postMessage({
        id,
        error: error instanceof Error ? error.message : String(error),
        refused: error instanceof ExcavationRefused,
      })
    );
};
