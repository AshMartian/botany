import { unprojectTerrain } from '../../src/models/terrain/PlanetTopology';

// A compiled public build exposes the same Pinia stores as the source game.
// These helpers observe live state; they do not alter a pose, balance or clock.
const target = window as any;
target.__colonyStores = () =>
  (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
target.__colonyGeographic = (point: { x: number; y: number; z: number }) => {
  const game = target.__GAME_DEBUG__.getState();
  return {
    ...unprojectTerrain(
      { x: point.x + game.terrainOrigin.x, z: point.z + game.terrainOrigin.z },
      game.terrainChart
    ),
    y: point.y,
  };
};
