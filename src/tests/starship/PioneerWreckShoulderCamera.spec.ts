import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, MeshBuilder, Vector3, Color3, Ray } from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import Camera from '@/models/playerSelf/Camera';
import WorldManager from '@/models/terrain/WorldManager';
import { startPioneerWreckView } from '@/services/PioneerWreckView';
import type { PioneerWrecks } from '@/models/starship/WreckInventory';

it('keeps the shoulder boom outside the opaque wreck on the recorded reload approach', async () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0, chunkId: '0_0' }) });
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(1000 / 60);
  const player = usePlayerStore();
  player.setPlayerId('wreck-camera');
  player.addPlayer('wreck-camera', Color3.White());
  WorldManager.setGlobalPlayerPosition(new Vector3(3760.55245, 0, 3746.33847), 'raster');
  MeshBuilder.CreateBox('playerFoot_wreck-camera', {}, scene);
  const head = MeshBuilder.CreateBox('playerHead_wreck-camera', {}, scene);
  head.position.set(0, 1.2, 0);
  head.isVisible = false;
  const records = {
    version: 1,
    wrecks: [
      {
        id: 'camera-wreck',
        owner: 'wreck-camera',
        anchor: { x: 3758, y: 0, z: 3744 },
        speed: 25,
        items: [],
      },
    ],
  } as PioneerWrecks;
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue(records);
  const camera = new Camera();
  const view = startPioneerWreckView(scene);
  try {
    await view.refresh();
    const documentRef = document;
    vi.stubGlobal('document', undefined);
    scene.render();
    vi.stubGlobal('document', documentRef);
    const hull = scene.getTransformNodeByName('pioneer-wreck-camera-wreck');
    expect(hull).not.toBeNull();
    for (const mesh of hull!.getChildMeshes()) mesh.computeWorldMatrix(true);
    const uncorrected = new Vector3(-0.5, -0.644, -3.86);
    const ray = new Ray(head.position, uncorrected.normalizeToNew(), uncorrected.length());
    const obstacle = scene.pickWithRay(
      ray,
      (mesh) => mesh.metadata?.pioneerCameraObstacle === true && mesh.isEnabled()
    );
    expect(obstacle?.hit).toBe(true);
    for (let i = 0; i < 45; i++) (camera as any).follow(head);
    const span = camera.babylonCamera.position.subtract(head.position);
    const actual = new Ray(head.position, span.normalizeToNew(), span.length());
    const hit = scene.pickWithRay(
      actual,
      (mesh) => mesh.metadata?.pioneerCameraObstacle === true && mesh.isEnabled()
    );
    expect(hit?.hit ? hit.distance : Infinity).toBeGreaterThanOrEqual(span.length() - 0.05);
  } finally {
    camera.cleanup();
    view.dispose();
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
