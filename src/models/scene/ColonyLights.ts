import {
  Color3,
  ClusteredLightContainer,
  PointLight,
  SpotLight,
  Vector3,
  type Scene,
  type TransformNode,
} from '@babylonjs/core';
import { FLOODLIGHT, type FloodlightSettings } from '../building/FloodlightSpec';
import { pointFloodlight } from '../building/FloodlightModel';

interface Fixture {
  origin: Vector3;
  axis: Vector3;
  tint: Color3;
  angle: number;
  range: number;
  intensity: number;
}
const { origin, direction } = FLOODLIGHT;
const flood: Fixture = {
  origin: new Vector3(origin.x, origin.y, origin.z),
  axis: new Vector3(direction.x, direction.y, direction.z),
  tint: new Color3(1, 0.76, 0.47),
  angle: FLOODLIGHT.angle,
  range: FLOODLIGHT.range,
  intensity: 290,
};
function canopy(height: number, radius: number, tint: Color3): Fixture {
  return {
    origin: new Vector3(0, height, 0),
    axis: new Vector3(0, -1, 0),
    angle: 2 * Math.atan(radius / height),
    intensity: height * height * 1.65,
    range: radius * 1.5,
    tint,
  };
}
const home = new Color3(1, 0.68, 0.39);
const fixtures = new Map<string, Fixture>([
  [FLOODLIGHT.id, flood],
  ['hydroponics_01', canopy(1.95, 3.3, new Color3(0.59, 0.92, 1))],
  ['mycelium_dome_01', canopy(8.5, 13, new Color3(0.73, 1, 0.68))],
  ['habitat_dome_01', canopy(3.25, 5.1, home)],
  ['residential_tower_01', { ...canopy(3.2, 5, home), origin: new Vector3(0, 3.2, 3.6) }],
]);

type Mount = {
  id: string;
  root: TransformNode;
  fixture: Fixture;
  distance: number;
  level: number;
  flood: boolean;
  previewLevel?: number;
};
const districts = new WeakMap<Scene, Set<Mount>>();

// Register placed roots only. Follow relocation, chart rebases and rotation.
export function mountFixture(root: TransformNode, id: string, type: string) {
  const fixture = fixtures.get(type);
  if (!fixture) return;
  const scene = root.getScene();
  const mounts = districts.get(scene) ?? new Set<Mount>();
  districts.set(scene, mounts);
  const mount: Mount = { root, fixture, id, distance: 0, level: 0, flood: type === FLOODLIGHT.id };
  mounts.add(mount);
  root.onDisposeObservable.addOnce(() => mounts.delete(mount));
  if (!mount.flood) return;
  return {
    point(settings: FloodlightSettings) {
      const { origin, direction, tint } = pointFloodlight(root, settings);
      mount.fixture = { ...flood, origin, axis: direction, tint };
    },
    preview(level?: number) {
      mount.previewLevel = level;
    },
  };
}

function aim(light: SpotLight, mount: Mount) {
  const { fixture: f, root, level } = mount;
  const matrix = root.computeWorldMatrix();
  Vector3.TransformCoordinatesToRef(f.origin, matrix, light.position);
  Vector3.TransformNormalToRef(f.axis, matrix, light.direction);
  light.direction.normalize();
  if (light.metadata !== mount.id) {
    light.angle = f.angle;
    light.innerAngle = f.angle * (mount.flood ? 0.69 : 0.54);
    light.range = f.range;
  }
  // A colour edit reuses the same slot and site ID.
  if (!light.diffuse.equals(f.tint)) {
    light.diffuse.copyFrom(f.tint);
    f.tint.scaleToRef(0.24, light.specular);
  }
  light.intensity = f.intensity * level;
  light.metadata = mount.id;
}

// Cluster the local lights into one lighting slot on capable GPUs. Keep
// four-slot materials on small devices. No per-fixture shadow maps.
export function districtLights(scene: Scene) {
  const signal = new PointLight('Terr-A signal', Vector3.Zero(), scene);
  signal.range = 3.9;
  signal.radius = 0.14;
  signal.shadowEnabled = false;
  signal.intensity = 0;
  const clustered =
    scene.getEngine().getCaps().maxTexturesImageUnits >= 20 &&
    ClusteredLightContainer.IsLightSupported(signal)
      ? new ClusteredLightContainer('Colony lights', [signal], scene)
      : null;
  const limit = clustered ? 16 : 2;
  const beams: SpotLight[] = [];
  const candidates: Mount[] = [];
  function frame(
    eye: Vector3,
    levels: ReadonlyMap<string, { level: number }>,
    focus: string | null
  ) {
    candidates.length = 0;
    const mounts = districts.get(scene);
    if (mounts)
      for (const mount of mounts) {
        const supply = levels.get(mount.id);
        if (!supply) continue;
        const level = mount.previewLevel ?? supply.level;
        if (!level || !mount.root.isEnabled()) continue;
        const d = Vector3.DistanceSquared(eye, mount.root.position);
        if (d > 180 * 180) continue;
        mount.level = level;
        mount.distance = focus === mount.id ? -1 : d * (mount.flood ? 0.8 : 1);
        candidates.push(mount);
      }
    if (candidates.length > limit) candidates.sort((a, b) => a.distance - b.distance);
    const count = Math.min(limit, candidates.length);
    for (let i = 0; i < count; i++) {
      let beam = beams[i];
      if (!beam) {
        beam = new SpotLight('District fixture ' + i, Vector3.Zero(), Vector3.Down(), 1, 2, scene);
        beam.shadowEnabled = false;
        clustered?.addLight(beam);
        beams.push(beam);
      }
      aim(beam, candidates[i]);
    }
    for (let i = count; i < beams.length; i++) {
      beams[i].intensity = 0;
      beams[i].metadata = null;
    }
  }
  return { signal, frame, beams, clustered };
}
