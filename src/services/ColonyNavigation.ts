import { type RoomOwner } from '@/services/shared/SharedActions';
import type { Scene } from '@babylonjs/core';
import type { ProductionNavigation, ProductionState } from '@/models/machines/Production';
import { activeOreFrame } from '@/models/terrain/OreCoordinates';
import { excavatedGround } from '@/models/terrain/ExcavatedGround';
import { sceneGroundNavigation } from './RoverService';
import { remoteHeight, remoteObstacles, pinRemoteTerrain } from './RemoteTerrain';
import type { ExcavationService } from './ExcavationService';

/** Background simulation and dispatch approvals share one terrain contract.
 * Player driving/placement retain the visible-world checks in RoverService. */
export function colonyNavigation(
  scene: Scene,
  state: ProductionState,
  excavation?: ExcavationService
): ProductionNavigation {
  const nav = sceneGroundNavigation(scene);
  if (activeOreFrame() === 'raster') {
    const floor = excavatedGround(state);
    const origin = nav.engineOrigin;
    const obstacles = nav.ground.obstacles;
    const top = (x: number, z: number) =>
      window.terrainManager?.sampleHeightAtEngine(x - origin.x, z - origin.z)?.y ??
      remoteHeight(x, z);
    nav.ground = {
      ...nav.ground,
      roads: state.roads,
      obstacles: [...remoteObstacles(), ...nav.ground.obstacles],
      loaded: ({ x, z }) => top(x, z) !== null,
      sample: ({ x, z }) => {
        const y = top(x, z);
        return y === null ? null : floor(x, z, y);
      },
    };
    nav.pinQuarry = async ({ x, z }, room?: RoomOwner) => {
      await pinRemoteTerrain(x, z, 8, room);
      nav.ground.obstacles = [...remoteObstacles(), ...obstacles];
    };
  }
  if (excavation) {
    nav.operate = (site, ledger, shot) => excavation.operate(site, ledger, shot);
    nav.excavate = (site, ledger) => excavation.automate(site, ledger, true);
    nav.mineOre = (site, ledger) => excavation.mineOre(site, ledger, true);
  }
  return nav;
}
