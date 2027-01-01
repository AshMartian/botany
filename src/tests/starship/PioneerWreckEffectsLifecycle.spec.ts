import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import WorldManager from '@/models/terrain/WorldManager';
import { startPioneerWreckView } from '@/services/PioneerWreckView';
import { setGameSaveClient } from '@/services/GameSaves';
import { createTestGameClient } from '../persistence/testTransport';
import type { PioneerWrecks } from '@/models/starship/WreckInventory';

vi.mock('@/models/starship/StarshipModel', () => ({
  createStarship: (scene: Scene) => {
    const root = new TransformNode('test-ship', scene);
    MeshBuilder.CreateBox('test-hull', {}, scene).parent = root;
    return {
      root,
      setLanding() {},
      setHatch() {},
      setThrust() {},
      dispose() {
        root.dispose();
      },
    };
  },
}));
vi.mock('@/services/CrosshairService', () => ({
  default: { registerInteractionHandler() {}, unregisterInteractionHandler() {} },
}));

it('keeps only one nearby plume for many wrecks and disposes it on range loss and save switch', async () => {
  setActivePinia(createPinia());
  usePlayerStore().selfPlayerId = 'pilot';
  WorldManager.setGlobalPlayerPosition(new Vector3(5000, 0, 5000), 'raster');
  const engine = new NullEngine();
  const scene = new Scene(engine);
  new FreeCamera('camera', Vector3.Zero(), scene);
  const foot = MeshBuilder.CreateBox('playerFoot_pilot', {}, scene);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  const wrecks = {
    version: 1,
    wrecks: Array.from({ length: 10 }, (_, i) => ({
      id: `wreck-${i}`,
      owner: 'pilot',
      anchor: { x: 5000, y: 0, z: 5003 },
      speed: 18,
      items: [],
    })),
  } as PioneerWrecks;
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue(wrecks);
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const view = startPioneerWreckView(scene);
  await view.refresh();
  scene.render();
  expect(scene.particleSystems).toHaveLength(2);
  foot.position.x = 100;
  now += 300;
  scene.render();
  expect(scene.particleSystems).toHaveLength(0);
  foot.position.x = 0;
  now += 300;
  scene.render();
  expect(scene.particleSystems).toHaveLength(2);
  setGameSaveClient(createTestGameClient());
  expect(scene.particleSystems).toHaveLength(0);
  view.dispose();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
