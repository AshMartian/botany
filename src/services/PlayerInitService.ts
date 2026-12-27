import PlayerSpawner from '@/models/playerOnline/PlayerSpawner';
import { Vector3 } from '@babylonjs/core';

export default class PlayerInitService {
  static async spawnPlayerAndSetupShadows(playerSpawner: PlayerSpawner, spawnPosition: Vector3) {
    await playerSpawner.spawnPlayer(spawnPosition);
    if (globalThis.environment) {
      globalThis.environment.setupPlayerShadows();
    }
  }
}
