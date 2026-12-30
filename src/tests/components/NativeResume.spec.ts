import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ native: true }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => api.native, invoke: vi.fn() }));
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  api.native = true;
});
afterEach(() => vi.restoreAllMocks());
it('consumes the chosen restart resume marker exactly once', async () => {
  const { consumeNativeResume } = await import('@/services/NativeUpdates');
  localStorage.setItem('terraform-native-resume', '1');
  expect(consumeNativeResume()).toBe(true);
  expect(consumeNativeResume()).toBe(false);
});
it('leaves browser startup unchanged', async () => {
  api.native = false;
  const { consumeNativeResume } = await import('@/services/NativeUpdates');
  localStorage.setItem('terraform-native-resume', '1');
  expect(consumeNativeResume()).toBe(false);
  expect(localStorage.getItem('terraform-native-resume')).toBe('1');
});
it('falls back to the normal menu when storage is unavailable', async () => {
  const { consumeNativeResume } = await import('@/services/NativeUpdates');
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw Error('denied');
  });
  expect(consumeNativeResume()).toBe(false);
});
