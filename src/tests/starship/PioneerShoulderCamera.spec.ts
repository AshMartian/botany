import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, MeshBuilder, Vector3, Color3, Ray } from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { startPersonalStarship } from '@/services/PersonalStarship';
import Camera from '@/models/playerSelf/Camera';
it.each([0, Math.PI])(
  'keeps the shoulder boom clear of actual opaque ship geometry while walking stairs at yaw %s',
  (yaw) => {
    setActivePinia(createPinia());
    localStorage.clear();
    const engine = new NullEngine(),
      scene = new Scene(engine);
    vi.stubGlobal('scene', scene);
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0, chunkId: '0_0' }) });
    vi.spyOn(engine, 'getDeltaTime').mockReturnValue(1000 / 60);
    const player = usePlayerStore();
    player.setPlayerId('shoulder');
    player.addPlayer('shoulder', Color3.White());
    MeshBuilder.CreateBox('playerFoot_shoulder', {}, scene);
    const head = MeshBuilder.CreateBox('playerHead_shoulder', {}, scene);
    head.isVisible = false;
    const doc = document;
    vi.stubGlobal('document', undefined);
    const ship = startPersonalStarship(scene);
    vi.stubGlobal('document', doc);
    const root = scene.getTransformNodeByName('pioneer-shuttle')!;
    root.computeWorldMatrix(true);
    for (const m of root.getChildMeshes()) m.computeWorldMatrix(true);
    const camera = new Camera();
    try {
      for (const z of [9, 6.8, 4.9, 3, 1.6, 1.3, 1.1]) {
        const floor = z < 1.3 ? 2.05 : z < 4.9 ? 2.05 - ((z - 1.3) * 1.98) / 3.6 : 0;
        head.position.copyFrom(root.position.add(new Vector3(0, floor + 0.94 + 1.2, z)));
        head.rotation.y = yaw;
        for (let frame = 0; frame < 45; frame++) (camera as any).follow(head);
        const span = camera.babylonCamera.position.subtract(head.position),
          ray = new Ray(head.position, span.normalizeToNew(), span.length());
        const hit = scene.pickWithRay(
          ray,
          (m) => m.metadata?.pioneerCameraObstacle === true && m.isEnabled()
        );
        expect(
          hit?.hit ? hit.distance : Infinity,
          `opaque panel within boom at z${z}`
        ).toBeGreaterThanOrEqual(span.length() - 0.05);
        expect(camera.babylonCamera.position.subtract(head.position).length()).toBeGreaterThan(0.1);
      }
    } finally {
      camera.cleanup();
      ship.dispose();
      scene.dispose();
      engine.dispose();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  }
);
