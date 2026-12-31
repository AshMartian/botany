import {
  Color3,
  Color4,
  MeshBuilder,
  Mesh,
  VertexBuffer,
  StandardMaterial,
  type FreeCamera,
  type Scene,
} from '@babylonjs/core';
import { flightAltitude, type FlightEnvironment } from '@/models/starship/PlanetFlight';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';

/** Far-flight reference sphere. Fine, edited terrain remains the landing authority.
 * The launch tangent basis stays fixed during an orbit; only a supported terrain
 * handover may rebase it. This layer never constrains horizontal velocity. */
export const PIONEER_PLANET_VIEW = {
  curvedSurfaceAltitude: 180,
  terrainFadeStart: 1500,
  terrainFadeRange: 1000,
  skyFadeStart: 500,
  skyFadeAtmosphereFraction: 0.8,
  fogExitAltitude: 1000,
};
export function createPioneerPlanetScene(scene: Scene, view = PIONEER_PLANET_VIEW) {
  const planet = MeshBuilder.CreateSphere(
    'Pioneer curved Mars',
    { diameter: 2, segments: 64 },
    scene
  );
  const material = new StandardMaterial('Pioneer distant regolith', scene);
  material.diffuseColor = new Color3(0.58, 0.28, 0.14);
  material.specularColor.setAll(0);
  material.emissiveColor = new Color3(0.035, 0.012, 0.005);
  material.fogEnabled = false;
  planet.material = material;
  planet.isPickable = false;
  planet.setEnabled(false);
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
      (mesh): mesh is Mesh => mesh instanceof Mesh && /^terrain_chunk_/.test(mesh.name)
    )
  );
  const added = scene.onNewMeshAddedObservable.add((mesh) => {
    if (mesh instanceof Mesh && /^terrain_chunk_/.test(mesh.name)) terrain.add(mesh);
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
    update(s: RocketFlightState, e: FlightEnvironment, camera: FreeCamera) {
      const h = flightAltitude(s, e),
        a = e.anchor ?? { x: 0, y: 0, z: 0 };
      planet.position.set(a.x, a.y - e.planet.radius - 2, a.z);
      planet.scaling.setAll(e.planet.radius);
      planet.setEnabled(h > view.curvedSurfaceAltitude);
      const fade = Math.min(1, Math.max(0, (h - view.terrainFadeStart) / view.terrainFadeRange));
      for (const mesh of terrain) {
        if (fade > 0) {
          if (!terrainVisibility.has(mesh)) terrainVisibility.set(mesh, mesh.visibility);
          mesh.visibility = (terrainVisibility.get(mesh) ?? 1) * (1 - fade);
        } else if (terrainVisibility.has(mesh)) {
          mesh.visibility = terrainVisibility.get(mesh) ?? mesh.visibility;
          terrainVisibility.delete(mesh);
        }
      }
      const space = Math.min(
        1,
        Math.max(
          0,
          (h - view.skyFadeStart) / (e.planet.atmosphere.top * view.skyFadeAtmosphereFraction)
        )
      );
      stars.setEnabled(space > 0.05);
      stars.visibility = space;
      stars.scaling.setAll(e.planet.radius * 2 + Math.max(0, h));
      const wasActive = active;
      active = h > Math.min(view.fogExitAltitude, e.planet.atmosphere.top * 0.2);
      if (active) {
        scene.fogEnabled = false;
        const space = Math.min(
          1,
          Math.max(
            0,
            (h - view.skyFadeStart) / (e.planet.atmosphere.top * view.skyFadeAtmosphereFraction)
          )
        );
        scene.clearColor = Color4.Lerp(prior.clear, new Color4(0.001, 0.002, 0.007, 1), space);
        if (sky) sky.visibility = skyVisibility * (1 - space);
      } else {
        scene.fogEnabled = prior.fog;
        if (wasActive) scene.clearColor.copyFrom(prior.clear);
        if (sky) sky.visibility = skyVisibility;
      }
      camera.maxZ = Math.max(6000, e.planet.radius * 5 + Math.max(0, h) * 3);
      // The camera helper owns subject focus and radial orientation. Applying
      // another basis rotation here would move the focus off a horizontal hull.
    },
    restore() {
      planet.setEnabled(false);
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
      scene.onNewMeshAddedObservable.remove(added);
      scene.onMeshRemovedObservable.remove(removed);
      planet.dispose();
      material.dispose();
      stars.dispose();
      starMaterial.dispose();
      this.restore();
    },
  };
}
