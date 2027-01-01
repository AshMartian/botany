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
  InstancedMesh,
  VertexBuffer,
  StandardMaterial,
  type FreeCamera,
  type Scene,
  type AbstractMesh,
  type Node,
} from '@babylonjs/core';
import { flightAltitude, type FlightEnvironment } from '@/models/starship/PlanetFlight';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';
import { FlightGlobeSurface } from '@/models/starship/FlightGlobeSurface';
import { getLiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import WorldManager from '@/models/terrain/WorldManager';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { flightMetresPerSceneUnit } from '@/models/starship/FlightSceneFrame';
import { NATIVE_FLIGHT_FADE } from '@/models/starship/FlightNativeFrame';

/** Far-flight reference sphere. Fine, edited terrain remains the landing authority.
 * The launch tangent basis stays fixed during an orbit; only a supported terrain
 * handover may rebase it. This layer never constrains horizontal velocity. */
export const PIONEER_PLANET_VIEW = {
  curvedSurfaceAltitude: 70,
  ...NATIVE_FLIGHT_FADE,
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
  const terrainVisibility = new Map<AbstractMesh, number>();
  const fineWorld = new Set<AbstractMesh>();
  const discovery = new Set<AbstractMesh>();
  const newlyAdded = new Set<AbstractMesh>();
  const knownMeshes = new Set(scene.meshes);
  let meshTail = scene.meshes.length;
  let nextDiscovery = 0;
  let appliedFade = 0;
  const classify = (mesh: AbstractMesh): 'fine' | 'excluded' | 'pending' => {
    let fine = false;
    // Children may inherit their registration from a TransformNode or an instanced root.
    // Exclusion wins over any terrain/building metadata farther down the same hierarchy.
    for (let node: Node | null = mesh, depth = 0; node && depth < 32; node = node.parent, depth++) {
      const name = node.name,
        metadata = node.metadata;
      if (/^flight_staged_/.test(name)) return 'pending';
      if (
        /^(pioneer|Mars sky|playerFoot_|playerHead_|characterRoot_)/i.test(name) ||
        metadata?.personalStarship ||
        metadata?.landingTarget ||
        metadata?.pioneerStair
      )
        return 'excluded';
      if (
        /^(terrain_chunk_|scree_|outcrop_)/.test(name) ||
        metadata?.isTerrainChunk ||
        metadata?.type === 'placedBuilding' ||
        metadata?.buildingId ||
        metadata?.isResource ||
        metadata?.nativeChunkId !== undefined ||
        metadata?.basalt
      )
        fine = true;
    }
    return fine ? 'fine' : 'pending';
  };
  const visibilityOwner = (mesh: AbstractMesh): AbstractMesh =>
    mesh instanceof InstancedMesh ? mesh.sourceMesh : mesh;
  const restoreMesh = (mesh: AbstractMesh) => {
    const owner = visibilityOwner(mesh),
      visibility = terrainVisibility.get(owner);
    if (visibility !== undefined && !owner.isDisposed()) owner.visibility = visibility;
    terrainVisibility.delete(owner);
  };
  const fadeMesh = (mesh: AbstractMesh, fade: number) => {
    if (fade <= 0) {
      restoreMesh(mesh);
      return;
    }
    const owner = visibilityOwner(mesh);
    if (!terrainVisibility.has(owner)) terrainVisibility.set(owner, owner.visibility);
    owner.visibility = terrainVisibility.get(owner)! * (1 - fade);
  };
  const retireFineMesh = (mesh: AbstractMesh) => {
    if (!fineWorld.delete(mesh)) return;
    const owner = visibilityOwner(mesh);
    // Babylon instances inherit opacity from their source; keep that source faded
    // while another anchored instance still uses it. Hidden source flags stay untouched.
    for (const remaining of fineWorld) if (visibilityOwner(remaining) === owner) return;
    restoreMesh(mesh);
  };
  const discoverMesh = (mesh: AbstractMesh, fade: number) => {
    if (mesh.isDisposed()) {
      discovery.delete(mesh);
      retireFineMesh(mesh);
      return;
    }
    const kind = classify(mesh);
    if (kind === 'fine') {
      fineWorld.add(mesh);
      fadeMesh(mesh, fade);
    } else {
      retireFineMesh(mesh);
    }
    // Revisit unknown metadata/parenting and fine roots with a bounded round robin.
    // Staged meshes stay untouched until a commit explicitly renames them native terrain.
    if (kind !== 'excluded') discovery.add(mesh);
  };
  // One initial registration pass; subsequent discovery is event-fed, never a scene scan.
  for (const mesh of scene.meshes) discoverMesh(mesh, 0);
  const enqueueMesh = (mesh: AbstractMesh) => {
    if (mesh.isDisposed() || knownMeshes.has(mesh)) return;
    knownMeshes.add(mesh);
    newlyAdded.add(mesh);
  };
  const added = scene.onNewMeshAddedObservable.add(enqueueMesh);
  const removed = scene.onMeshRemovedObservable.add((mesh) => {
    knownMeshes.delete(mesh);
    newlyAdded.delete(mesh);
    meshTail = Math.min(meshTail, scene.meshes.length);
    discovery.delete(mesh);
    retireFineMesh(mesh);
    terrainVisibility.delete(mesh);
  });
  const prior = { fog: scene.fogEnabled, clear: scene.clearColor.clone() };
  const surfaceColor = new Color4();
  // An orbital fade may outlive several weather samples or a camera change.
  // The clear buffer already contains the space blend, so never feed it back.
  const surfaceClear = () => {
    const horizon: Color3 | undefined =
      scene.metadata?.skyProjection?.horizon ?? scene.metadata?.horizon;
    return horizon ? surfaceColor.set(horizon.r, horizon.g, horizon.b, 1) : prior.clear;
  };
  const sky = scene.getMeshByName('Mars sky');
  const skyVisibility = sky?.visibility ?? 1;
  let active = false;
  return {
    update(
      s: RocketFlightState,
      e: FlightEnvironment,
      camera: FreeCamera,
      geographicAnchor?: { x: number; z: number },
      globeOnly = false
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
      const showGlobe = globeOnly || sceneHeight > view.curvedSurfaceAltitude;
      if (showGlobe && !connected) {
        connectOverview();
      }
      anchorScratch.set((e.anchor?.x ?? 0) / k, (e.anchor?.y ?? 0) / k, (e.anchor?.z ?? 0) / k);

      // The streaming radius and terrain fade are in native units. Bring the
      // globe into the local atmosphere *before* the first chunks appear, even
      // on profiles where 1000 physical metres falls inside that overlap.
      const edge = view.terrainFadeStart + view.terrainFadeRange;
      const band = view.terrainFadeRange / 2;
      const airTop = edge + band;
      const t = Math.min(1, Math.max(0, (airTop - sceneHeight) / band));
      const haze = t * t * (3 - 2 * t);
      globe.update(s, e, geographic, showGlobe, h, haze);
      const fade = globeOnly
        ? 1
        : Math.min(1, Math.max(0, (sceneHeight - view.terrainFadeStart) / view.terrainFadeRange));
      const now = performance.now();
      if (now >= nextDiscovery) {
        nextDiscovery = now + 100;
        // Babylon defers onNewMeshAdded until a later task. Read only the appended
        // tail (bounded to 64), so the next visual update can fade fresh geometry
        // before that notification arrives. Removal/reordering still has the event path.
        for (let appended = 0; meshTail < scene.meshes.length && appended < 64; appended++)
          enqueueMesh(scene.meshes[meshTail++]);
        let remaining = 64;
        // Fresh arrivals take priority over the retained metadata/parenting checks.
        for (const mesh of newlyAdded) {
          newlyAdded.delete(mesh);
          discoverMesh(mesh, fade);
          if (--remaining === 0) break;
        }
        const budget = Math.min(remaining, discovery.size);
        if (budget > 0) {
          let inspected = 0;
          for (const mesh of discovery) {
            discovery.delete(mesh);
            discoverMesh(mesh, fade);
            if (++inspected >= budget) break;
          }
        }
      }
      if (fade !== appliedFade) {
        for (const mesh of fineWorld) fadeMesh(mesh, fade);
        appliedFade = fade;
      }
      const space =
        Math.min(1, Math.max(0, (h - skyStart) / skyRange)) *
        Math.min(1, Math.max(0, (sceneHeight - airTop) / band));
      stars.setEnabled(space > 0.05);
      stars.visibility = space;
      stars.scaling.setAll((e.planet.radius * 2 + Math.max(0, h)) / k);
      const wasActive = active;
      active =
        sceneHeight > airTop &&
        clearance > Math.min(view.fogExitAltitude, e.planet.atmosphere.top * 0.2);
      if (active) {
        scene.fogEnabled = false;
        Color4.LerpToRef(surfaceClear(), spaceColor, space, clearColor);
        scene.clearColor.copyFrom(clearColor);
        if (sky) sky.visibility = skyVisibility * (1 - space);
      } else {
        scene.fogEnabled = prior.fog;
        if (wasActive) scene.clearColor.copyFrom(surfaceClear());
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
      appliedFade = 0;
      scene.fogEnabled = prior.fog;
      if (sky) sky.visibility = skyVisibility;
      if (active) scene.clearColor.copyFrom(surfaceClear());
      active = false;
    },
    dispose() {
      disposed = true;
      this.restore();
      scene.onNewMeshAddedObservable.remove(added);
      scene.onMeshRemovedObservable.remove(removed);
      discovery.clear();
      newlyAdded.clear();
      knownMeshes.clear();
      fineWorld.clear();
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
