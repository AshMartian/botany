import { withTerrainWriterMutex } from './TerrainWriterMutex';
const active = new Map<string, Set<symbol>>(),
  waiters = new Set<() => void>();
/** Register before the first async load. Bulk work drains these earlier operations before claiming the world writer mutex. */
export function trackTerrainWrite<T>(id: string, operation: () => Promise<T>): Promise<T> {
  const token = Symbol(id),
    set = active.get(id) ?? new Set<symbol>();
  set.add(token);
  active.set(id, set);
  return withTerrainWriterMutex('terrain:' + id, operation).finally(() => {
    set.delete(token);
    if (!set.size) active.delete(id);
    for (const notify of waiters) notify();
    waiters.clear();
  });
}
export async function withBulkTerrainBarrier<T>(
  ids: readonly string[],
  operation: () => Promise<T>
): Promise<T> {
  for (let tries = 0; tries < 8; tries++) {
    while (ids.some((id) => active.get(id)?.size))
      await new Promise<void>((resolve) => waiters.add(resolve));
    let retry = false,
      result: T | undefined;
    await withTerrainWriterMutex('bulk-earthwork', async () => {
      if (ids.some((id) => active.get(id)?.size)) {
        retry = true;
        return;
      }
      result = await operation();
    });
    if (!retry) return result as T;
  }
  throw Error('Terrain writers are busy. Wait for the current work and review again.');
}
