import { freshStorage } from '../persistence/gameStorage';
import { createTestGameClient } from '../persistence/testTransport';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ native: true }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => api.native, invoke: vi.fn() }));
freshStorage();
beforeEach(async () => {
  vi.resetModules();
  (await import('@/services/GameSaves')).setGameSaveClient(createTestGameClient());
  localStorage.clear();
  api.native = true;
});
afterEach(() => vi.restoreAllMocks());
it('consumes the chosen restart resume marker exactly once', async () => {
  const { consumeNativeResume } = await import('@/services/NativeUpdates');
  localStorage.setItem('terraform-native-resume', '1');
  await (await import('@/services/GameRecords')).hydrateRecords();
  expect(await consumeNativeResume()).toBe(true);
  expect(await consumeNativeResume()).toBe(false);
});
it('leaves browser startup unchanged', async () => {
  api.native = false;
  const { consumeNativeResume } = await import('@/services/NativeUpdates');
  localStorage.setItem('terraform-native-resume', '1');
  await (await import('@/services/GameRecords')).hydrateRecords();
  expect(await consumeNativeResume()).toBe(false);
  expect(localStorage.getItem('terraform-native-resume')).toBe('1');
});
it('stops startup if the resume record is inaccessible', async () => {
  const { consumeNativeResume } = await import('@/services/NativeUpdates');
  (await import('@/services/GameSaves')).gameSaves().close();
  await expect(consumeNativeResume()).rejects.toThrow();
});
