import { installTerrainCollisions } from '@/models/terrain/TerrainCollisions';
import { VertexBuffer, StandardMaterial } from '@babylonjs/core';
import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, TransformNode, MeshBuilder, Vector3, Color3 } from '@babylonjs/core';
import Move from '@/models/common/Move';
import Collisions from '@/models/mehanics/Collisions';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { createPioneerStairs } from '@/models/starship/PioneerStairs';
it.each([1, 3])(
  'uses the actual four-foot Move probes at frame ratio %s to walk a restored stair and return to ground',
  (ratio) => {
    setActivePinia(createPinia());
    const engine = new NullEngine(),
      scene = new Scene(engine);
    vi.stubGlobal('scene', scene);
    vi.stubGlobal('average', ratio);
    vi.stubGlobal('collisions', new Collisions());
    const player = usePlayerStore();
    player.setPlayerId('stair-walker');
    player.addPlayer('stair-walker', Color3.White());
    const app = useAppStore();
    app.isPlayerSpawned = true;
    const root = new TransformNode('ship', scene);
    root.position.set(0.066834054, 251.855745824, -11.433016724);
    const stairs = createPioneerStairs(scene, root);
    const ground = MeshBuilder.CreateGround(
      'native floor',
      { width: 30, height: 30, subdivisions: 30, updatable: true },
      scene
    );
    ground.position.copyFrom(root.position);
    const positions = ground.getVerticesData(VertexBuffer.PositionKind)!;
    const height = (z: number) => -0.69787 + Math.max(0, z - 6.8) * 0.29;
    for (let i = 0; i < positions.length; i += 3) positions[i + 1] = height(positions[i + 2]);
    ground.updateVerticesData(VertexBuffer.PositionKind, positions);
    ground.refreshBoundingInfo();
    ground.material = new StandardMaterial('terrain', scene);
    ground.metadata = {
      isTerrainChunk: true,
      terrainChunk: { getResolution: () => 31, getMutablePositions: () => positions },
    };
    ground.checkCollisions = true;
    ground.computeWorldMatrix(true);
    installTerrainCollisions(scene);
    stairs.conformGround(() => root.position.y - 0.69787);
    const foot = MeshBuilder.CreateBox(
      'playerFoot_stair-walker',
      { width: 0.6, height: 1.78, depth: 0.6 },
      scene
    );
    foot.isPickable = false;
    foot.ellipsoid.set(0.3, 0.89, 0.3);
    foot.position.copyFrom(root.position.add(new Vector3(0, -0.06 + 0.96, 9)));
    foot.rotation.y = Math.PI;
    MeshBuilder.CreateBox('playerHead_stair-walker', {}, scene);
    const move = new Move('stair-walker');
    try {
      player.setForward('stair-walker', {
        front: true,
        back: false,
        left: false,
        right: false,
        sprint: false,
        isMoving: true,
      });
      const trace: unknown[] = [];
      for (let i = 0; i < 600 && foot.position.z > root.position.z + 1.15; i++) {
        foot.computeWorldMatrix(true);
        scene.onBeforeAnimationsObservable.notifyObservers(scene);
        if (trace.length < 30 && foot.position.z - root.position.z < 7.2)
          trace.push({
            dz: foot.position.z - root.position.z,
            y: foot.position.y - root.position.y,
            hit: move.pointGrounded?.pickedMesh?.name,
            dist: move.pointGrounded?.distance,
            ray: move.pointGrounded?.ray?.length,
            step: move.nextStep.clone(),
          });
      }
      expect(
        foot.position.z - root.position.z,
        JSON.stringify({ position: foot.position, trace })
      ).toBeLessThan(1.5);
      expect(foot.position.y - root.position.y).toBeGreaterThan(2.7);
      player.setForward('stair-walker', {
        front: false,
        back: true,
        left: false,
        right: false,
        sprint: false,
        isMoving: true,
      });
      for (let i = 0; i < 600 && foot.position.z < root.position.z + 8; i++) {
        foot.computeWorldMatrix(true);
        scene.onBeforeAnimationsObservable.notifyObservers(scene);
      }
      expect(foot.position.z - root.position.z).toBeGreaterThan(7.8);
      expect(foot.position.y - root.position.y).toBeLessThan(0.8);
    } finally {
      move.dispose();
      stairs.dispose();
      scene.dispose();
      engine.dispose();
      vi.unstubAllGlobals();
    }
  }
);
