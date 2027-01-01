import { Vector3, type Scene } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { usePlayerStore } from '@/stores/playerStore';
import { useStarshipStore } from '@/stores/starshipStore';

/** The hidden robot follows the inertial ship in flight, so its engine X/Z is
 * not a flat terrain-chart address. Only the ship adapter may stream its fine
 * tangent patch or explicitly load and rotate into a new geographic frame. */
export function streamGroundPlayerTerrain(scene: Scene): void {
  if (useStarshipStore().piloting) return;
  const id = usePlayerStore().selfPlayerId;
  if (!id) return;
  const player = scene.getMeshByName('playerFoot_' + id);
  if (player && window.terrainManager) window.terrainManager.updateChunks(player.position);
}

/** An orbital body offset is not a player terrain address. Flight kinematics have
 * their own durable snapshot; keep the avatar's pre-spawn recovery on support. */
export function playerTerrainCheckpointPosition(enginePosition: Vector3): Vector3 {
  const ship = useStarshipStore();
  if (ship.piloting && ship.anchor) return new Vector3(ship.anchor.x, ship.anchor.y, ship.anchor.z);
  return WorldManager.toGlobal(enginePosition);
}
