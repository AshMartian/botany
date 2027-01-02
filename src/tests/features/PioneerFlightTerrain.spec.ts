import { afterEach, expect, it, vi } from 'vitest';
import {
  preparePioneerFlightTerrain,
  type PreparedFlightTerrain,
} from '@/services/PioneerFlightTerrain';

afterEach(() => vi.useRealTimers());
const region = () => ({ dispose: vi.fn() }) as unknown as PreparedFlightTerrain;

it('returns the ready region without committing it or moving an actor', async () => {
  const ready = { ...region(), commit: vi.fn() };
  const prepareFlightRegion = vi.fn(async () => ready);
  expect(await preparePioneerFlightTerrain({ prepareFlightRegion }, { x: 4000, z: 5000 })).toBe(
    ready
  );
  expect(ready.commit).not.toHaveBeenCalled();
  expect(ready.dispose).not.toHaveBeenCalled();
});

it('bounds a stalled terrain preparation and retires a late result', async () => {
  vi.useFakeTimers();
  let finish!: (value: PreparedFlightTerrain) => void;
  let signal!: AbortSignal;
  const prepareFlightRegion = vi.fn((_point: { x: number; z: number }, s?: AbortSignal) => {
    signal = s!;
    return new Promise<PreparedFlightTerrain>((resolve) => {
      finish = resolve;
    });
  });
  const flight = preparePioneerFlightTerrain(
    { prepareFlightRegion },
    { x: 4000, z: 5000 },
    { timeoutMs: 100 }
  );
  const failed = expect(flight).rejects.toMatchObject({ name: 'TimeoutError' });
  await vi.advanceTimersByTimeAsync(100);
  await failed;
  expect(signal.aborted).toBe(true);
  const late = region();
  finish(late);
  await Promise.resolve();
  expect(late.dispose).toHaveBeenCalledOnce();
});

it('propagates an abort promptly without waiting for native chunk IO', async () => {
  const controller = new AbortController();
  const prepareFlightRegion = vi.fn(() => new Promise<PreparedFlightTerrain>(() => {}));
  const flight = preparePioneerFlightTerrain(
    { prepareFlightRegion },
    { x: 4000, z: 5000 },
    { signal: controller.signal }
  );
  controller.abort();
  await expect(flight).rejects.toMatchObject({ name: 'AbortError' });
});
