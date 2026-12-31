import { savedRecord } from '@/services/GameRecords';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { AbstractEngine, MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
const loading = vi.hoisted(() => ({ register: vi.fn() }));
vi.mock('@babylonjs/core/Loading/loadingScreen', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@babylonjs/core/Loading/loadingScreen')>();
  return {
    ...actual,
    RegisterLoadingScreen: (...args: Parameters<typeof actual.RegisterLoadingScreen>) => {
      loading.register();
      return actual.RegisterLoadingScreen(...args);
    },
  };
});
import { DefaultLoadingScreen } from '@babylonjs/core/Loading/loadingScreen';
import PlayerSpawner from '@/models/playerOnline/PlayerSpawner';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore } from '@/stores/playerStore';

let engine: NullEngine, scene: Scene, spawner: PlayerSpawner;
let oldOrigin: Vector3,
  oldManager: typeof window.terrainManager,
  oldMap: typeof window.miniMap,
  oldScene: Scene;
let terrain: {
  getChunkSize: ReturnType<typeof vi.fn>;
  getChunkKey: ReturnType<typeof vi.fn>;
  loadedChunks: Map<string, unknown>;
  lockForTeleport: ReturnType<typeof vi.fn>;
  clearAllChunks: ReturnType<typeof vi.fn>;
  loadChunk: ReturnType<typeof vi.fn>;
  updateGeology: ReturnType<typeof vi.fn>;
  loadSurroundingChunksAsync: ReturnType<typeof vi.fn>;
  hasInitialized: boolean;
};
let player: ReturnType<typeof MeshBuilder.CreateBox>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  localStorage.clear();
  setActivePinia(createPinia());
  oldOrigin = WorldManager.getGlobalPlayerPosition();
  oldManager = window.terrainManager;
  oldMap = window.miniMap;
  oldScene = globalThis.scene;
  WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 200));
  usePlayerStore().setPlayerId('travel-test');
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  player = MeshBuilder.CreateBox('playerFoot_travel-test', {}, scene);
  player.position.set(2, 80, 3);
  const ground = MeshBuilder.CreateGround(
    'native-landing-ground',
    { width: 128, height: 128 },
    scene
  );
  ground.position.y = 50;
  ground.computeWorldMatrix(true);
  const chunk = { getMesh: () => ground, isFullyReady: () => true };
  terrain = {
    getChunkSize: vi.fn(() => 128),
    getChunkKey: vi.fn((x: number, z: number) => `${x}_${z}`),
    loadedChunks: new Map(),
    lockForTeleport: vi.fn(),
    clearAllChunks: vi.fn(async () => undefined),
    loadChunk: vi.fn(async () => chunk),
    updateGeology: vi.fn(),
    loadSurroundingChunksAsync: vi.fn(),
    hasInitialized: false,
  };
  window.terrainManager = terrain as unknown as NonNullable<typeof window.terrainManager>;
  window.miniMap = { show: vi.fn() } as unknown as NonNullable<typeof window.miniMap>;
  vi.spyOn(SharedPlayerState.getInstance(), 'findPlayerMesh').mockReturnValue(player);
  vi.spyOn(BuildingSpawnService, 'rebaseBuildings').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  spawner = new PlayerSpawner(scene);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
  WorldManager.setGlobalPlayerPosition(oldOrigin);
  window.terrainManager = oldManager;
  window.miniMap = oldMap;
  globalThis.scene = oldScene;
});

describe('Atlas transfer loading registration and cleanup', () => {
  it('explicitly registers the installed default Babylon loading-screen factory', () => {
    expect(loading.register).toHaveBeenCalled();
    expect(
      AbstractEngine.DefaultLoadingScreenFactory(document.createElement('canvas'))
    ).toBeInstanceOf(DefaultLoadingScreen);
  });

  it('loads terrain and changes origin through the actual transfer path, then hides UI exactly once', async () => {
    const display = vi.spyOn(engine, 'displayLoadingUI'),
      hide = vi.spyOn(engine, 'hideLoadingUI');
    const target = new Vector3(500, 0, 600);
    expect(await spawner.teleportToVirtualPosition(target)).toBe(true);
    expect(display).toHaveBeenCalledOnce();
    expect(hide).toHaveBeenCalledOnce();
    expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual(target.asArray());
    const grid = WorldManager.getChunkCoordinates(target);
    expect(terrain.loadChunk).toHaveBeenCalledExactlyOnceWith(grid.x, grid.y);
    expect(player.position.asArray()).toEqual([0, 52, 0]);
    expect(terrain.lockForTeleport).toHaveBeenCalledWith(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(terrain.loadSurroundingChunksAsync).toHaveBeenCalledExactlyOnceWith(grid.x, grid.y);
    expect(terrain.lockForTeleport).toHaveBeenLastCalledWith(false);
    expect(terrain.hasInitialized).toBe(true);
    expect(savedRecord('playerGlobalPosition').position).toEqual({
      x: 500 / WorldManager.WORLD_WIDTH,
      z: 600 / WorldManager.WORLD_HEIGHT,
    });
  });

  it('uses the flight overlay rather than the engine loading graphic during a cinematic transfer', async () => {
    useAppStore().cinematicActive = true;
    const display = vi.spyOn(engine, 'displayLoadingUI'),
      hide = vi.spyOn(engine, 'hideLoadingUI');
    expect(await spawner.teleportToVirtualPosition(new Vector3(500, 0, 600))).toBe(true);
    expect(display).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
    expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([500, 0, 600]);
  });

  it('contains a loading UI failure before origin changes and reports it instead of rejecting Atlas transfer', async () => {
    const failure = new Error('LoadingScreen registration unavailable');
    vi.spyOn(engine, 'displayLoadingUI').mockImplementation(() => {
      throw failure;
    });
    const hide = vi.spyOn(engine, 'hideLoadingUI');
    expect(await spawner.teleportToVirtualPosition(new Vector3(500, 0, 600))).toBe(false);
    expect(console.error).toHaveBeenCalledWith('Teleportation failed:', failure);
    expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([100, 0, 200]);
    expect(terrain.clearAllChunks).not.toHaveBeenCalled();
    expect(terrain.loadChunk).not.toHaveBeenCalled();
    expect(terrain.lockForTeleport).not.toHaveBeenCalled();
    expect(hide).toHaveBeenCalledOnce();
  });

  it('hides UI once when the player is missing and preserves the existing origin', async () => {
    vi.mocked(SharedPlayerState.getInstance().findPlayerMesh).mockReturnValue(null);
    const hide = vi.spyOn(engine, 'hideLoadingUI');
    expect(await spawner.teleportToVirtualPosition(new Vector3(500, 0, 600))).toBe(false);
    expect(hide).toHaveBeenCalledOnce();
    expect(terrain.loadChunk).not.toHaveBeenCalled();
    expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([100, 0, 200]);
  });

  it('unlocks terrain and hides UI after a terrain load failure', async () => {
    terrain.loadChunk.mockRejectedValueOnce(new Error('Terrain unavailable'));
    const hide = vi.spyOn(engine, 'hideLoadingUI');
    expect(await spawner.teleportToVirtualPosition(new Vector3(500, 0, 600))).toBe(false);
    expect(terrain.lockForTeleport).toHaveBeenLastCalledWith(false);
    expect(terrain.hasInitialized).toBe(false);
    expect(hide).toHaveBeenCalledOnce();
  });

  it('does not replace a successful transfer result with an optional loading-screen cleanup error', async () => {
    vi.spyOn(engine, 'hideLoadingUI').mockImplementation(() => {
      throw new Error('Overlay already removed');
    });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await spawner.teleportToVirtualPosition(new Vector3(500, 0, 600))).toBe(true);
    expect(warning).toHaveBeenCalledWith('Teleport loading UI cleanup failed:', expect.any(Error));
    expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([500, 0, 600]);
  });
});

it('does not enable controls on a replacement mission after delayed position persistence', async () => {
  let finish!: () => void,
    current = true;
  const original = window.playerController,
    enableControls = vi.fn();
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const saving = vi.spyOn(spawner, 'savePlayerPosition').mockReturnValue(gate);
  try {
    const spawning = spawner.spawnPlayer(new Vector3(500, 0, 600), () => current);
    await vi.advanceTimersByTimeAsync(1);
    expect(saving).toHaveBeenCalledOnce();
    current = false;
    window.playerController = { enableControls } as unknown as NonNullable<
      typeof window.playerController
    >;
    finish();
    await spawning;
    await vi.advanceTimersByTimeAsync(200);
    expect(enableControls).not.toHaveBeenCalled();
    expect(terrain.loadSurroundingChunksAsync).not.toHaveBeenCalled();
  } finally {
    finish();
    window.playerController = original;
  }
});

it.each(['actor', 'service'])(
  'rejects an in-progress teleport when the %s changes on the same terrain',
  async (kind) => {
    let resolve!: (value: null) => void;
    const gate = new Promise<null>((resume) => {
      resolve = resume;
    });
    terrain.loadChunk.mockImplementationOnce(() => gate);
    const hide = vi.spyOn(engine, 'hideLoadingUI');
    const saving = vi.spyOn(spawner, 'savePlayerPosition');
    let owned = true;
    const attempt = spawner.teleportToVirtualPosition(new Vector3(500, 0, 600), () => owned);
    await vi.waitFor(() => expect(terrain.loadChunk).toHaveBeenCalled());
    if (kind === 'actor') usePlayerStore().setPlayerId('replacement');
    else owned = false;
    resolve(null);
    expect(await attempt).toBe(false);
    expect(saving).not.toHaveBeenCalled();
    expect(hide).toHaveBeenCalledOnce();
    expect(terrain.lockForTeleport.mock.calls).toEqual([[true], [false]]);
    expect(window.miniMap!.show).not.toHaveBeenCalled();
  }
);

it.each(['actor', 'service'])(
  'releases only its lock after %s cancellation during the streaming delay',
  async (kind) => {
    const hide = vi.spyOn(engine, 'hideLoadingUI');
    let owned = true;
    expect(await spawner.teleportToVirtualPosition(new Vector3(500, 0, 600), () => owned)).toBe(
      true
    );
    if (kind === 'actor') usePlayerStore().setPlayerId('replacement');
    else owned = false;
    await vi.advanceTimersByTimeAsync(100);
    expect(terrain.loadSurroundingChunksAsync).not.toHaveBeenCalled();
    expect(terrain.lockForTeleport.mock.calls).toEqual([[true], [false]]);
    expect(hide).toHaveBeenCalledOnce();
  }
);

it.each([
  [true, true],
  [false, true],
  [true, false],
  [false, false],
])(
  'preserves newer terrain and UI ownership (same spawner=%s, during load=%s)',
  async (same, loading) => {
    const hide = vi.spyOn(engine, 'hideLoadingUI');
    let release!: () => void;
    const gate = new Promise<null>((resolve) => {
      release = () => resolve(null);
    });
    const target = new Vector3(500, 0, 600);
    if (loading) terrain.loadChunk.mockImplementationOnce(() => gate);
    const old = spawner.teleportToVirtualPosition(target);
    if (loading) await vi.waitFor(() => expect(terrain.loadChunk).toHaveBeenCalled());
    else expect(await old).toBe(true);
    hide.mockClear();
    vi.mocked(window.miniMap!.show).mockClear();
    let complete!: () => void;
    const nextGate = new Promise<null>((resolve) => {
      complete = () => resolve(null);
    });
    terrain.loadChunk.mockImplementationOnce(() => nextGate);
    const next = (same ? spawner : new PlayerSpawner(scene)).teleportToVirtualPosition(target);
    await vi.waitFor(() => expect(terrain.loadChunk).toHaveBeenCalledTimes(2));
    release();
    if (loading) expect(await old).toBe(false);
    await vi.advanceTimersByTimeAsync(120);
    expect(terrain.lockForTeleport.mock.calls).toEqual([[true], [true]]);
    expect(hide).not.toHaveBeenCalled();
    expect(window.miniMap!.show).not.toHaveBeenCalled();
    expect(terrain.loadSurroundingChunksAsync).not.toHaveBeenCalled();
    complete();
    expect(await next).toBe(false);
    expect(terrain.lockForTeleport.mock.calls).toEqual([[true], [true], [false]]);
    expect(hide).toHaveBeenCalledOnce();
  }
);
