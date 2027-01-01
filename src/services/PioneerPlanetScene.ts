import {
  flightTerrainRadius,
  length,
  planetVectorToAddress,
  localPositionToPlanet,
} from '@/models/starship/PlanetFlight';
import {
  Color3,
  Color4,
  Mesh,
  VertexBuffer,
  StandardMaterial,
  type FreeCamera,
  type Scene,
} from '@babylonjs/core';
import { flightAltitude, type FlightEnvironment } from '@/models/starship/PlanetFlight';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';
import { FlightGlobeSurface } from '@/models/starship/FlightGlobeSurface';
import { getLiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import WorldManager from '@/models/terrain/WorldManager';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { flightMetresPerSceneUnit } from '@/models/starship/FlightSceneFrame';

/** Far-flight reference sphere. Fine, edited terrain remains the landing authority.
 * The launch tangent basis stays fixed during an orbit; only a supported terrain
 * handover may rebase it. This layer never constrains horizontal velocity. */
export const PIONEER_PLANET_VIEW = {
  curvedSurfaceAltitude: 70,
  terrainFadeStart: 80,
  terrainFadeRange: 120,
  skyFadeStart: 500,
  skyFadeAtmosphereFraction: 0.8,
  fogExitAltitude: 1000,
};
export function createPioneerPlanetScene(scene: Scene, view = PIONEER_PLANET_VIEW) {
  const globe = new FlightGlobeSurface(scene);
  let connected = false;
  let disposed = false;
  const connectOverview = () => {
    if (disposed || scene.isDisposed) return false;
    if (connected) return true;
    try {
      globe.connect(getLiveMapTileAdapter());
      connected = true;
      return true;
    } catch {
      // A headless scene can still render the reference globe without game stores.
      return false;
    }
  };
  const anchorScratch = Vector3.Zero();
  const spaceColor = new Color4(0.001, 0.002, 0.007, 1);
  const clearColor = new Color4();
  const stars = new Mesh('Pioneer orbital stars', scene);
  const starMaterial = new StandardMaterial('Pioneer orbital starlight', scene);
  starMaterial.disableLighting = true;
  starMaterial.emissiveColor = new Color3(0.75, 0.8, 0.95);
  starMaterial.pointsCloud = true;
  starMaterial.pointSize = 1.6;
  starMaterial.fogEnabled = false;
  stars.material = starMaterial;
  stars.isUnIndexed = true;
  stars.isPickable = false;
  stars.infiniteDistance = true;
  const positions: number[] = [];
  let seed = 713;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 480; i++) {
    const y = random() * 2 - 1,
      a = random() * Math.PI * 2,
      r = Math.sqrt(1 - y * y);
    positions.push(r * Math.cos(a), y, r * Math.sin(a));
  }
  stars.setVerticesData(VertexBuffer.PositionKind, positions);
  stars.setEnabled(false);
  const terrainVisibility = new Map<Mesh, number>();
  const terrain = new Set(
    scene.meshes.filter(
      (mesh): mesh is Mesh =>
        mesh instanceof Mesh && /^(terrain_chunk|flight_staged)_/.test(mesh.name)
    )
  );
  const added = scene.onNewMeshAddedObservable.add((mesh) => {
    if (mesh instanceof Mesh && /^(terrain_chunk|flight_staged)_/.test(mesh.name))
      terrain.add(mesh);
  });
  const removed = scene.onMeshRemovedObservable.add((mesh) => {
    if (mesh instanceof Mesh) {
      terrain.delete(mesh);
      terrainVisibility.delete(mesh);
    }
  });
  const prior = { fog: scene.fogEnabled, clear: scene.clearColor.clone() };
  const sky = scene.getMeshByName('Mars sky');
  const skyVisibility = sky?.visibility ?? 1;
  let active = false;
  return {
    update(
      s: RocketFlightState,
      e: FlightEnvironment,
      camera: FreeCamera,
      geographicAnchor?: { x: number; z: number }
    ) {
      const h = flightAltitude(s, e),
        k = flightMetresPerSceneUnit(e);
      const geographic =
        geographicAnchor ??
        WorldManager.toGlobal(
          new Vector3((e.anchor?.x ?? 0) / k, (e.anchor?.y ?? 0) / k, (e.anchor?.z ?? 0) / k)
        );
      const radial = localPositionToPlanet(s.position, e),
        address = planetVectorToAddress(radial, geographic, e.planet);
      const ground = globe.heightAt(address) ?? (e.anchor?.y ?? 0) / k;
      const groundAltitude = flightTerrainRadius(e, ground) - e.planet.radius;
      const clearance = Math.max(0, length(radial) - flightTerrainRadius(e, ground)),
        sceneHeight = clearance / k;
      const skyStart = Math.max(view.skyFadeStart, groundAltitude + 500);
      const skyRange = Math.max(500, e.planet.atmosphere.top - skyStart);
      if (sceneHeight > view.curvedSurfaceAltitude && !connected) {
        connectOverview();
      }
      anchorScratch.set((e.anchor?.x ?? 0) / k, (e.anchor?.y ?? 0) / k, (e.anchor?.z ?? 0) / k);

      globe.update(s, e, geographic, sceneHeight > view.curvedSurfaceAltitude, h);
      const fade = Math.min(
        1,
        Math.max(0, (sceneHeight - view.terrainFadeStart) / view.terrainFadeRange)
      );
      for (const mesh of terrain) {
        if (fade > 0) {
          if (!terrainVisibility.has(mesh)) terrainVisibility.set(mesh, mesh.visibility);
          mesh.visibility = (terrainVisibility.get(mesh) ?? 1) * (1 - fade);
        } else if (terrainVisibility.has(mesh)) {
          mesh.visibility = terrainVisibility.get(mesh) ?? mesh.visibility;
          terrainVisibility.delete(mesh);
        }
      }
      const space = Math.min(1, Math.max(0, (h - skyStart) / skyRange));
      stars.setEnabled(space > 0.05);
      stars.visibility = space;
      stars.scaling.setAll((e.planet.radius * 2 + Math.max(0, h)) / k);
      const wasActive = active;
      active = clearance > Math.min(view.fogExitAltitude, e.planet.atmosphere.top * 0.2);
      if (active) {
        scene.fogEnabled = false;
        const space = Math.min(1, Math.max(0, (h - skyStart) / skyRange));
        Color4.LerpToRef(prior.clear, spaceColor, space, clearColor);
        scene.clearColor.copyFrom(clearColor);
        if (sky) sky.visibility = skyVisibility * (1 - space);
      } else {
        scene.fogEnabled = prior.fog;
        if (wasActive) scene.clearColor.copyFrom(prior.clear);
        if (sky) sky.visibility = skyVisibility;
      }
      camera.maxZ = Math.max(6000, (e.planet.radius * 5 + Math.max(0, h) * 3) / k);
      // The camera helper owns subject focus and radial orientation. Applying
      // another basis rotation here would move the focus off a horizontal hull.
    },
    restore() {
      globe.restore();
      stars.setEnabled(false);
      for (const [mesh, visibility] of terrainVisibility)
        if (!mesh.isDisposed()) mesh.visibility = visibility;
      terrainVisibility.clear();
      scene.fogEnabled = prior.fog;
      if (sky) sky.visibility = skyVisibility;
      if (active) scene.clearColor.copyFrom(prior.clear);
      active = false;
    },
    dispose() {
      disposed = true;
      this.restore();
      scene.onNewMeshAddedObservable.remove(added);
      scene.onMeshRemovedObservable.remove(removed);
      globe.dispose();
      stars.dispose();
      starMaterial.dispose();
    },
    coarseHeightAt: (address: { x: number; z: number }) => globe.heightAt(address),
    prepareOverview: (): Promise<boolean> =>
      connectOverview() ? globe.prepareOverview() : Promise.resolve(false),
    diagnostics: () => globe.diagnostics(),
  };
}
