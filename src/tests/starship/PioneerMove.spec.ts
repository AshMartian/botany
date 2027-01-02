import { installTerrainCollisions } from '@/models/terrain/TerrainCollisions';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import { sampleGridHeightTriangle } from '@/models/terrain/TerrainHeightSampler';
import { Mesh, VertexBuffer, StandardMaterial } from '@babylonjs/core';
import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, TransformNode, MeshBuilder, Vector3, Color3 } from '@babylonjs/core';
import Move from '@/models/common/Move';
import Collisions from '@/models/mehanics/Collisions';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { createPioneerStairs } from '@/models/starship/PioneerStairs';
import { assessLandingContacts } from '@/models/starship/LandingContacts';
import { landingApproachClear } from '@/models/starship/LandingSites';

// The 4 x 12 native sample window under the saved journey-01 stair corridor
// (patch_49_6, x=46..49, z=31..42). No download, edits or flattened approach.
function shoreTile(scene: Scene) {
  const rows = [
    [36038, 36028, 36018, 36009],
    [36043, 36034, 36025, 36019],
    [36046, 36038, 36030, 36023],
    [36051, 36041, 36032, 36025],
    [36051, 36041, 36032, 36029],
    [36071, 36036, 36025, 36033],
    [36073, 35993, 36001, 36034],
    [35804, 35871, 35961, 36027],
    [35674, 35810, 35950, 36031],
    [35811, 35904, 36007, 36065],
    [36186, 36143, 36110, 36120],
    [36252, 36227, 36176, 36168],
  ];
  const heightmapData = new Float32Array(128 * 128).fill(36025 / 65535);
  rows.forEach((row, i) =>
    heightmapData.set(row.map((raw) => raw / 65535), (127 - 31 - i) * 128 + 46)
  );
  const { positions, indices } = buildTerrainMeshBuffers({
    heightmapData,
    chunkX: 6,
    chunkY: 49,
    chunkSize: 128,
    resolution: 128,
    heightScale: 512,
  });
  const ground = new Mesh('terrain_chunk_6_49', scene);
  ground.setVerticesData(VertexBuffer.PositionKind, positions, true);
  ground.setIndices(indices);
  ground.position.set(-32, 0, -32);
  ground.metadata = {
    isTerrainChunk: true,
    terrainChunk: { getResolution: () => 128, getMutablePositions: () => positions },
  };
  const height = (x: number, z: number) =>
    sampleGridHeightTriangle(positions, 128, 128, x + 32, z + 32);
  expect(height(16, 0)).toBeCloseTo(286.29661, 4);
  expect(height(16, 9)).toBeCloseTo(286.3909, 4);
  const position = { x: 16, y: 286.5858908033371, z: 0 };
  const contacts = assessLandingContacts({ ...position, height });
  // New landings must avoid this crossfall. Existing saves still need a
  // physically walkable return to the hatch at their original anchor.
  expect(
    landingApproachClear(
      { position, contacts, yaw: 0, distance: 0 },
      { waypoint: position, obstacles: [], height }
    )
  ).toBe('approach');
  return { ground, height };
}

function restoredTile(scene: Scene, root: TransformNode) {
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
  ground.metadata = {
    isTerrainChunk: true,
    terrainChunk: { getResolution: () => 31, getMutablePositions: () => positions },
  };
  return { ground, height: () => root.position.y - 0.69787 };
}

it.each([
  { ratio: 1, shore: false },
  { ratio: 3, shore: false },
  { ratio: 1, shore: true },
  { ratio: 3, shore: true },
])(
  'walks the stair both ways using Move at frame ratio $ratio, saved shore=$shore',
  ({ ratio, shore }) => {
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
    if (shore) root.position.set(16, 286.5858908033371, 0);
    else root.position.set(0.066834054, 251.855745824, -11.433016724);
    const stairs = createPioneerStairs(scene, root);
    const { ground, height } = shore ? shoreTile(scene) : restoredTile(scene, root);
    ground.material = new StandardMaterial('terrain', scene);
    ground.checkCollisions = true;
    ground.computeWorldMatrix(true);
    installTerrainCollisions(scene);
    stairs.conformGround(height);
    const foot = MeshBuilder.CreateBox(
      'playerFoot_stair-walker',
      { width: 0.6, height: 1.78, depth: 0.6 },
      scene
    );
    foot.isPickable = false;
    foot.ellipsoid.set(0.3, 0.89, 0.3);
    if (shore) foot.position.set(16.002947916205482, 287.4370057379081, 8.979308235330587);
    else foot.position.copyFrom(root.position.add(new Vector3(0, -0.06 + 0.96, 9)));
    foot.rotation.y = shore ? 3.1400368000035357 : Math.PI;
    MeshBuilder.CreateBox('playerHead_stair-walker', {}, scene);
    const move = new Move('stair-walker');
    try {
      let steps = 0;
      if (shore) {
        // Inspect every completed ellipsoid sweep, including all substeps of
        // slow frames. The visual sole sits 5 cm below the collision body.
        foot.onCollisionPositionChangeObservable.add(({ x, y, z }) => {
          steps++;
          const floor = height(x, z);
          expect(floor).not.toBeNull();
          expect(y - 0.94 - floor!, `boot clearance at (${x}, ${z})`).toBeGreaterThanOrEqual(
            -0.06
          );
        });
      }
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
      if (shore) {
        for (let i = 0; i < 120 && foot.position.z < 9.3; i++) {
          foot.computeWorldMatrix(true);
          scene.onBeforeAnimationsObservable.notifyObservers(scene);
        }
        expect(foot.position.z, JSON.stringify(foot.position)).toBeGreaterThanOrEqual(9.3);
        expect(steps).toBeGreaterThan(0);
      }
    } finally {
      move.dispose();
      stairs.dispose();
      scene.dispose();
      engine.dispose();
      vi.unstubAllGlobals();
    }
  }
);
