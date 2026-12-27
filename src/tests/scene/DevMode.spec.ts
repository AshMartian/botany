import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import { Settings } from '@/models/storage/Settings';

// Inspector is a large external UI; exercise our activation/lifetime guards at its public boundary.
const { show } = vi.hoisted(() => ({ show: vi.fn() }));
vi.mock('@babylonjs/inspector', () => ({ Inspector: { Show: show } }));
vi.mock('@babylonjs/node-editor', () => ({}));
import DevMode from '@/models/scene/DevMode';
let engine: NullEngine;
let ownedScene: Scene;
beforeEach(() => {
  vi.stubEnv('DEV', true);
  show.mockReset();
  Settings.setValueByName('dev_mode', false);
  engine = new NullEngine();
  ownedScene = new Scene(engine);
  globalThis.scene = ownedScene;
});
afterEach(() => {
  ownedScene.dispose();
  engine.dispose();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Settings.setValueByName('dev_mode', false);
});

test('production ignores a saved developer preference and explicit activation', async () => {
  vi.stubEnv('DEV', false);
  Settings.setValueByName('dev_mode', true);
  const mode = new DevMode();
  await mode.enabled();
  expect(show).not.toHaveBeenCalled();
});
test('repeated development activation opens only one inspector for its scene', async () => {
  const mode = new DevMode();
  await Promise.all([mode.enabled(), mode.enabled()]);
  expect(show).toHaveBeenCalledTimes(1);
  expect(show).toHaveBeenCalledWith(ownedScene, { overlay: true, globalRoot: document.body });
});
test('an inspector request cannot attach after its scene has been disposed', async () => {
  const mode = new DevMode();
  const request = mode.enabled();
  ownedScene.dispose();
  await request;
  expect(show).not.toHaveBeenCalled();
});
test('developer tool failures stay a warning instead of breaking game initialization', async () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  show.mockImplementation(() => {
    throw new Error('inspector unavailable');
  });
  const mode = new DevMode();
  await expect(Promise.resolve().then(() => mode.enabled())).resolves.toBeUndefined();
  expect(warning).toHaveBeenCalled();
});

test('the saved development preference still activates its inspector automatically', async () => {
  Settings.setValueByName('dev_mode', true);
  const mode = new DevMode();
  await mode.enabled();
  expect(show).toHaveBeenCalledTimes(1);
});

test('a pending inspector never attaches to a replaced active scene', async () => {
  const mode = new DevMode();
  const request = mode.enabled();
  const replacement = new Scene(engine);
  globalThis.scene = replacement;
  try {
    await request;
    expect(show).not.toHaveBeenCalled();
  } finally {
    replacement.dispose();
  }
});
