import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { usePlayerCameraStore, PLAYER_CAMERA_KEY } from '@/stores/playerCameraStore';
import { savedRecord, saveRecord } from '@/services/GameRecords';
vi.mock('@/services/GameRecords', () => ({ savedRecord: vi.fn(), saveRecord: vi.fn() }));
beforeEach(() => {
  vi.mocked(savedRecord).mockReset();
  vi.mocked(saveRecord).mockReset().mockResolvedValue(undefined);
  setActivePinia(createPinia());
});
it('applies a choice immediately and writes once, with same-choice and reopen inert', async () => {
  const store = usePlayerCameraStore();
  expect(store.mode).toBe('third-person');
  const pending = store.setMode('first-person');
  expect(store.mode).toBe('first-person');
  await pending;
  await store.setMode('first-person');
  expect(saveRecord).toHaveBeenCalledExactlyOnceWith(PLAYER_CAMERA_KEY, '1');
  setActivePinia(createPinia());
  vi.mocked(savedRecord).mockReturnValue('1');
  expect(usePlayerCameraStore().mode).toBe('first-person');
});
it('restores the acknowledged view on failure and allows a retry', async () => {
  const store = usePlayerCameraStore();
  vi.mocked(saveRecord).mockRejectedValueOnce(Error('storage unavailable'));
  await store.setMode('first-person');
  expect(store.mode).toBe('third-person');
  expect(store.storageMessage).toContain('Try again');
  expect(store.saving).toBe(false);
  await store.setMode('first-person');
  expect(store.mode).toBe('first-person');
  expect(store.storageMessage).toBe('');
});
