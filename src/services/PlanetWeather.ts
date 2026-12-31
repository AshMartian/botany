import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { worldPosition } from '@/models/machines/Spatial';
import type { Scene } from '@babylonjs/core';
import { bindClimate, windChannel } from '@/models/MarsClimate';
import WorldManager from '@/models/terrain/WorldManager';
import { projectTerrain, chartAt, type PlanetPoint } from '@/models/terrain/PlanetTopology';
import { airAt } from '@/models/scene/AirSample';
import type { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';

export function startWeather(scene: Scene, colony: ReturnType<typeof useColonyStore>) {
  const player = usePlayerStore();
  // Many systems ask for the same reading. Only resample a 4 m cell when
  // its neighbourhood may have changed. Keep known passes on streaming out.
  const channels = new Map<string, { value: number; refresh: number }>();
  const channel = (p: PlanetPoint) => {
    const chart = chartAt(p);
    const point = projectTerrain(p, chart);
    const x = Math.round(point.x / 4) * 4,
      z = Math.round(point.z / 4) * 4;
    const key = chart + ':' + x + ',' + z;
    const local = channels.get(key);
    const now = colony.data.clock;
    if (local && local.refresh > now) return local.value;
    const origin = WorldManager.getTerrainOrigin();
    const terrain = window.terrainManager;
    const sampled =
      terrain && chart === WorldManager.terrainChart
        ? windChannel(
            (dx, dz) => terrain.sampleHeightAtEngine(x + dx - origin.x, z + dz - origin.z)?.y
          )
        : undefined;
    const value = sampled ?? local?.value ?? 0;
    if (!local && channels.size >= 512) channels.delete(channels.keys().next().value!);
    channels.set(key, { value, refresh: now + (sampled === undefined ? 5 : 30) });
    return value;
  };
  const buildings = useBuildingStore();
  const sites = computed(() => new Map(buildings.placedBuildings.map((s) => [s.id, s])));
  const stop = bindClimate({
    site: (id) => {
      const site = sites.value.get(id);
      return site && (site.globalPosition ?? worldPosition(site, WorldManager.getSpatialOrigin()));
    },
    clock: () => colony.data.clock,
    landing: () => colony.data.waterFrame?.origin ?? WorldManager.getGlobalPlayerPosition(),
    observer: () => {
      const foot = scene.getMeshByName('playerFoot_' + player.selfPlayerId);
      return foot
        ? WorldManager.toGlobal(foot.absolutePosition)
        : WorldManager.getGlobalPlayerPosition();
    },
    dustFactor: (point) => airAt(colony.data.atmosphere, point).dustFactor,
    channel,
  });
  scene.onDisposeObservable.addOnce(stop);
}
