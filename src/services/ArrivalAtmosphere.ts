import {
  Camera, Color3, Constants, Mesh, MeshBuilder, PBRMaterial, RawTexture, type Scene, type ShadowGenerator,
  StandardMaterial, TransformNode, Vector3, VertexBuffer, VertexData,
} from '@babylonjs/core';
import { MachineParts } from '@/models/building/MachineParts';
import { detailSurface, surfaceTile } from '@/models/scene/SurfaceMaterials';
import { ARRIVAL_TIMES as t } from '@/models/starship/ArrivalTimeline';
import { SHOTS, smooth } from './ArrivalVehicle';

/** A single sky gradient and faint star field behind the bodies. */
export function createArrivalSky(scene: Scene, camera: Camera) {
  const sky = MeshBuilder.CreatePlane('arrival-sky', { size: 1 }, scene);
  sky.parent = camera;
  sky.position.z = 6000;
  const tint = new PBRMaterial('arrival-sky', scene);
  tint.unlit = true;
  tint.fogEnabled = false;
  sky.material = tint;
  const gradient = new Float32Array(16).fill(1);
  sky.setVerticesData(VertexBuffer.ColorKind, gradient, true);
  const stars = new Mesh('arrival-stars', scene);
  const light = new StandardMaterial('arrival-starlight', scene);
  light.disableLighting = true;
  light.fogEnabled = false;
  light.pointsCloud = true;
  light.pointSize = 1.35;
  stars.material = light;
  stars.isUnIndexed = true;
  stars.parent = camera;
  stars.position.z = 5700;
  const points: number[] = [];
  let seed = 617;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 450; i++) points.push(random() * 4 - 2, random() - 0.5, random() * 0.001);
  stars.setVerticesData(VertexBuffer.PositionKind, points);
  const zenith = new Color3(0.13, 0.38, 0.69);
  const horizon = new Color3(0.91, 0.89, 0.79);
  const night = new Color3(0.013, 0.023, 0.054);
  const dust = new Color3(0.92, 0.72, 0.57);
  const dusk = new Color3(0.45, 0.22, 0.17);
  return (time: number, aspect: number, height: number) => {
    const ortho = camera.mode === Camera.ORTHOGRAPHIC_CAMERA;
    const size = (z: number) => ortho ? height : 2 * Math.tan(camera.fov / 2) * z;
    sky.scaling.set(size(6000) * aspect * 1.02, size(6000) * 1.02, 1);
    stars.scaling.setAll(size(5700));
    const dark = smooth(time, 3.9, 9.2);
    const haze = smooth(time, t.entry, t.landing + 1);
    const top = Color3.Lerp(Color3.Lerp(zenith, night, dark), dusk, haze);
    const bottom = Color3.Lerp(Color3.Lerp(horizon, night, dark), dust, haze);
    for (let i = 0; i < 4; i++) (i < 2 ? bottom : top).toLinearSpace().toArray(gradient, 4 * i);
    sky.updateVerticesData(VertexBuffer.ColorKind, gradient);
    light.emissiveColor.set(0.36, 0.43, 0.55).scaleInPlace(dark * (1 - haze));
    stars.setEnabled(dark > 0.5 && haze < 0.7);
  };
}

function vapour(scene: Scene, parent: TransformNode) {
  const tile = surfaceTile('stone');
  const pixels = new Uint8Array(tile.length);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const i = 4 * (x + y * 128);
    const n = tile[i + 2] / 255;
    const radius = Math.hypot(x - 64, y - 64) / 64;
    const alpha = 1 - smooth(radius + n * 0.35, 0.35, 1);
    pixels.set([220 + n * 30, 212 + n * 35, 207 + n * 35, 220 * alpha], i);
  }
  const texture = RawTexture.CreateRGBATexture(pixels, 128, 128, scene);
  texture.hasAlpha = true;
  const paint = new StandardMaterial('pad-steam', scene);
  paint.disableLighting = true;
  paint.emissiveTexture = texture;
  paint.opacityTexture = texture;
  const source = MeshBuilder.CreatePlane('launch-vapour', { size: 1 }, scene);
  source.material = paint;
  source.isVisible = false;
  source.parent = parent;
  const clouds = Array.from({ length: 24 }, (_, i) => {
    const mesh = source.createInstance('steam-' + i);
    mesh.parent = parent;
    mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    return mesh;
  });
  return (time: number) => {
    paint.alpha = smooth(time, 0.1, 0.9) * (1 - 0.32 * smooth(time, 2.1, SHOTS.ascent));
    clouds.forEach((cloud, i) => {
      const age = Math.max(0, time - i * 0.075);
      const radius = age * (8 + i % 5);
      cloud.position.set((i % 2 ? -1 : 1) * radius, -5 + age * (1 + i % 3), radius * Math.sin(i * 2.39) * 0.65);
      cloud.scaling.set(1 + radius * 1.4, 1 + age * 8, 1);
    });
  };
}

export function createLaunchSite(scene: Scene, shadows?: ShadowGenerator) {
  const site = new TransformNode('arrival-launch-site', scene);
  const ground = new MachineParts(site);
  const gantry = new TransformNode('arrival-gantry', scene);
  gantry.parent = site;
  const tower = new MachineParts(gantry);
  const steel = (name: string, color: string) => {
    const m = new PBRMaterial(name, scene);
    m.albedoColor = Color3.FromHexString(color).toLinearSpace();
    m.roughness = 0.78;
    m.metallic = 0.15;
    detailSurface(m, 'alloy');
    return m;
  };
  const red = steel('gantry-red', '#b54529');
  const zinc = steel('gantry-steel', '#c2cac9');
  const dark = steel('gantry-shadow', '#404949');
  const grass = steel('cape-grass', '#697554');
  const water = steel('atlantic', '#3b7a91');
  ground.box(water, [0, -17, 0], [3600, 1, 3600]);
  ground.box(grass, [0, -16, -300], [1150, 1, 980]);
  ground.box(zinc, [0, -15, -60], [92, 1, 275]);
  for (const side of [-1, 1]) {
    tower.box(dark, [0, -8.5, side * 12], [42, 12, 9]);
    tower.box(red, [0, -2, side * 11], [44, 1, 11]);
    tower.box(dark, [side * 16, -3, 0], [15, 4, 20]);
  }
  // Four shoes bear on the actual undersides of the S-IC fins at Y = 1.30 m.
  // Triangulated stays reach the platform outside the open exhaust trench.
  const supports = new TransformNode('arrival-hold-downs', scene);
  supports.parent = gantry;
  const shoes = new MachineParts(supports);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2;
    const x = 5.9 * Math.sin(a), z = 5.9 * Math.cos(a);
    const footZ = Math.sign(z) * 6.45;
    shoes.box(zinc, [x, 1.1, z], [1.1, 0.4, 0.8], [0, a + Math.PI / 2, 0]);
    shoes.box(zinc, [x, -1.35, footZ], [3.5, 0.3, 1.4]);
    for (const dx of [-1.25, 1.25])
      shoes.link(red, [x + dx, -1.25, footZ], [x, 1, z], 0.58);
  }
  shoes.finish('supports');
  // Braced service tower, platforms, lift core, lightning mast and retractable arms.
  tower.box(dark, [20.5, -7.45, 3.5], [14.5, 14.1, 14.5]);
  tower.box(dark, [22, 55, 7], [5, 116, 5]);
  for (const x of [14, 27]) for (const z of [-3, 10])
    tower.link(red, [x, -1, z], [x, 116, z], 1.15, 1.15);
  const boom = new TransformNode('umbilical-arms', scene);
  boom.parent = gantry;
  // Stand the hinges proud of the front legs so the arms can park alongside.
  boom.position.set(12.1, 0, 0);
  const arms = new MachineParts(boom);
  for (let y = 0; y <= 110; y += 10) {
    tower.box(red, [20.5, y, 3.5], [14, 0.95, 14]);
    tower.link(zinc, [14, y + 1.4, -3.4], [27, y + 1.4, -3.4], 0.16);
    if (y >= 110) continue;
    for (const z of [-3, 10]) {
      tower.link(red, [14, y, z], [27, y + 10, z], 0.44, 0.44);
      tower.link(red, [27, y, z], [14, y + 10, z], 0.44, 0.44);
    }
    tower.link(red, [14, y, -3], [14, y + 10, 10], 0.4, 0.4);
    if (y > 20) {
      const end = y >= 80 ? -8.55 : -6.68;
      tower.box(red, [13, y, 0], [2.3, 0.85, 2.1]);
      tower.drum(red, [12.1, y + 1.5, 0], 0.68, 3.6);
      arms.box(zinc, [end / 2, y, 0], [-end, 0.85, 2.1]);
      arms.link(red, [0, y + 3, 0], [end, y, 0], 0.45);
    }
  }
  arms.finish('gantry');
  // The jib slews on a bearing seated on the tower cap. The mast, stays and
  // counterweight turn together. The lowest moving surface is at Y = 118.5 m.
  tower.box(red, [20.5, 116.25, 3.5], [14, 0.5, 14]);
  tower.drum(zinc, [21, 117.5, 3], 3.6, 2);
  const crane = new TransformNode('arrival-crane', scene);
  crane.parent = gantry;
  crane.position.set(21, 118.5, 3);
  const jib = new MachineParts(crane);
  jib.drum(dark, [0, 0.35, 0], 3.8, 0.7);
  jib.box(red, [-8, 1, 0], [32, 0.6, 1.8]);
  jib.box(dark, [6, 2.3, 0], [4, 2, 2.4]);
  jib.link(zinc, [0, 1, 0], [0, 11.5, 0], 0.65);
  for (const x of [-23, -12, 5]) jib.link(zinc, [0, 7.5, 0], [x, 1.2, 0], 0.2);
  jib.finish('jib');
  for (const x of [-135, -104, 145]) {
    ground.drum(zinc, [x, -4, 60], 20, 23);
    ground.drum(dark, [x, 5, 60], 20.1, 1.2);
    ground.link(zinc, [x, -11, 60], [0, -11, 40], 1.5);
  }
  ground.finish('grounds');
  tower.finish('cape');
  // Keep the ocean, distant storage tanks and billboards out of the shadow map.
  if (shadows) {
    for (const mesh of site.getChildMeshes()) mesh.receiveShadows = true;
    for (const mesh of gantry.getChildMeshes()) shadows.addShadowCaster(mesh, false);
  }
  const steam = vapour(scene, site);
  return (time: number) => {
    site.setEnabled(time < SHOTS.ascent);
    if (time >= SHOTS.ascent) return;
    crane.rotation.y = Math.PI / 8 * smooth(time, 0, t.liftoff * 0.9);
    boom.rotation.y = -1.45 * smooth(time, 0, t.liftoff);
    steam(time);
  };
}

/** A depth-tested, feathered shock sheet hugs the bow and windward tiles.
 * Expanding streamlines trail the wings and aft corners in the slipstream. */
export function createEntryWake(scene: Scene, ship: TransformNode) {
  const mesh = new Mesh('arrival-heating', scene);
  const positions: number[] = [], indices: number[] = [], colors: number[] = [];
  function sheet(path: Vector3[], width: Vector3, brightness: number) {
    const start = positions.length / 3;
    for (const [i, centre] of path.entries()) {
      const p = i / (path.length - 1);
      for (let j = -2; j <= 2; j++) {
        const edge = Math.abs(j) / 2;
        positions.push(...centre.add(width.scale(j * (0.3 + p))).asArray());
        colors.push(1, 0.55 - edge * 0.35, 0.12, (1 - p) * brightness * (1 - edge) ** 2);
        if (j === 2 || i === 0) continue;
        const k = start + i * 5 + j + 2;
        indices.push(k - 5, k, k + 1, k - 5, k + 1, k - 4);
      }
    }
  }
  for (const side of [-1, 1]) {
    sheet([[0, 9.22, -0.33], [0.26, 8.92, -0.65], [0.5, 8.14, -0.96],
      [0.84, 7, -1.13], [0.97, 5.8, -1.43], [1.24, 3.5, -1.53],
      [1.42, 1, -1.52], [1.72, -3, -0.1], [2.05, -8, 2.5]]
      .map(([x, y, z]) => new Vector3(side * x, y, z)), new Vector3(0, 0.27, -0.57), 0.85);
    for (let n = 0; n < 5; n++) {
      const wing = n <= 2;
      const x = wing ? 4.46 - 0.45 * n : 1.17 - 0.45 * (n - 3);
      const length = 10 + 6 * Math.cos(n * 2);
      const path = Array.from({ length: 10 }, (_, i) => {
        const d = length * i / 9;
        return new Vector3(side * (x + 0.055 * d), (wing ? 2.65 + n * 0.34 : 2) - d,
          (wing ? -0.52 : -1.45) + d * (0.51 - n * 0.023));
      });
      sheet(path, new Vector3(0, 0.15, -0.34), 0.42);
    }
  }
  const data = new VertexData();
  data.positions = positions;
  data.indices = indices;
  data.colors = colors;
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  data.normals = normals;
  data.applyToMesh(mesh);
  mesh.hasVertexAlpha = true;
  mesh.parent = ship;
  const glow = new PBRMaterial('arrival-shock', scene);
  glow.unlit = true;
  glow.backFaceCulling = false;
  glow.alphaMode = Constants.ALPHA_ADD;
  glow.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  mesh.material = glow;
  const tiles = scene.getMaterialByName('pioneer-thermal') as PBRMaterial;
  return (time: number) => {
    const heat = smooth(time, t.entry, t.entry + 1.4) * (1 - smooth(time, t.landing - 2.3, t.landing - 0.5));
    tiles.emissiveColor.set(0.33 * heat, 0.043 * heat, 0.01 * heat);
    mesh.setEnabled(heat > 0);
    glow.alpha = heat * (0.88 + 0.07 * Math.sin(time * 19));
  };
}
