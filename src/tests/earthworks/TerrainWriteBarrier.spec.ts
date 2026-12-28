import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { trackTerrainWrite, withBulkTerrainBarrier } from '@/models/terrain/TerrainWriteBarrier';
const gate = () => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};
it('drains a prior ordinary writer before beginning the bulk critical section', async () => {
  const entered = gate(),
    release = gate(),
    order: string[] = [];
  const writer = trackTerrainWrite('0_0', async () => {
    order.push('writer');
    entered.release();
    await release.promise;
    order.push('writer saved');
  });
  await entered.promise;
  const bulk = withBulkTerrainBarrier(['0_0'], async () => {
    order.push('bulk');
  });
  await Promise.resolve();
  expect(order).toEqual(['writer']);
  release.release();
  await writer;
  await bulk;
  expect(order).toEqual(['writer', 'writer saved', 'bulk']);
});
it('keeps a later ordinary operation outside an active bulk receipt section', async () => {
  const entered = gate(),
    release = gate(),
    order: string[] = [];
  const bulk = withBulkTerrainBarrier(['1_0'], async () => {
    order.push('bulk');
    entered.release();
    await release.promise;
    order.push('bulk saved');
  });
  await entered.promise;
  const ordinary = trackTerrainWrite('1_0', async () => {
    order.push('ordinary');
  });
  await Promise.resolve();
  expect(order).toEqual(['bulk']);
  release.release();
  await bulk;
  await ordinary;
  expect(order).toEqual(['bulk', 'bulk saved', 'ordinary']);
});
