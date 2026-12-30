import { buildBackhoe, deferAuger } from './BackhoeRig';
import { buildBed, buildLivingDome, models } from '../biology/FungalGeometry';
import type { Lineage } from '../biology/Biosphere';
import { buildArcology } from './Arcology';
import { buildRefinery } from './RefineryModel';
import { buildAtmospheric } from './AtmosphericModels';
import { buildMyceliumDome } from './MyceliumDome';
import { MachineParts, batchStaticParts, type Point } from './MachineParts';
import { buildIndustrial, buildWheels } from './IndustrialModels';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { furnishHabitat } from './HabitatInterior';
import { addEntranceAnchor } from '@/models/navigation/EntranceMarkers';
import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { ProceduralBuildingPreset } from './BuildObject';

interface PaletteMaterials {
  hull: PBRMaterial;
  darkMetal: PBRMaterial;
  accentMetal: PBRMaterial;
  cyanGlow: PBRMaterial;
  greenGlow: PBRMaterial;
  amberGlow: PBRMaterial;
  solarCell: PBRMaterial;
  domeShell: PBRMaterial;
}

function createMaterial(
  name: string,
  scene: Scene,
  options: {
    albedo: string;
    metallic: number;
    roughness: number;
    emissive?: string;
    emissiveIntensity?: number;
    alpha?: number;
  }
): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  mat.albedoColor = Color3.FromHexString(options.albedo);
  mat.metallic = options.metallic;
  mat.roughness = options.roughness;
  if (options.emissive) {
    mat.emissiveColor = Color3.FromHexString(options.emissive);
    mat.emissiveIntensity = options.emissiveIntensity ?? 1.4;
  }
  if (options.alpha !== undefined && options.alpha < 1) {
    mat.alpha = options.alpha;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  }
  if (mat.alpha < 1) detailSurface(mat, 'glazing');
  else if ((options.emissiveIntensity ?? 0) < 1)
    detailSurface(mat, name.endsWith('_solar') ? 'glazing' : 'cladding');
  return mat;
}

function createPalette(namePrefix: string, scene: Scene): PaletteMaterials {
  const cache: Partial<PaletteMaterials> = {};
  const getOrCreate = (
    key: keyof PaletteMaterials,
    suffix: string,
    options: Parameters<typeof createMaterial>[2]
  ): PBRMaterial => {
    return (cache[key] ??= createMaterial(`${namePrefix}_mat_${suffix}`, scene, options));
  };

  return {
    get hull() {
      return getOrCreate('hull', 'hull', {
        albedo: '#cfd8e3',
        metallic: 0.45,
        roughness: 0.42,
      });
    },
    get darkMetal() {
      return getOrCreate('darkMetal', 'dark', {
        albedo: '#333d4a',
        metallic: 0.72,
        roughness: 0.38,
      });
    },
    get accentMetal() {
      return getOrCreate('accentMetal', 'accent', {
        albedo: '#7b8fa6',
        metallic: 0.65,
        roughness: 0.32,
      });
    },
    get cyanGlow() {
      return getOrCreate('cyanGlow', 'cyan', {
        albedo: '#22e5ff',
        metallic: 0.1,
        roughness: 0.2,
        emissive: '#22e5ff',
        emissiveIntensity: 1.8,
      });
    },
    get greenGlow() {
      return getOrCreate('greenGlow', 'green', {
        albedo: '#38f278',
        metallic: 0.1,
        roughness: 0.25,
        emissive: '#28e868',
        emissiveIntensity: 1.7,
      });
    },
    get amberGlow() {
      return getOrCreate('amberGlow', 'amber', {
        albedo: '#ffaa2b',
        metallic: 0.15,
        roughness: 0.25,
        emissive: '#ff9500',
        emissiveIntensity: 1.6,
      });
    },
    get solarCell() {
      return getOrCreate('solarCell', 'solar', {
        albedo: '#0d2b6b',
        metallic: 0.85,
        roughness: 0.18,
        emissive: '#091f4d',
        emissiveIntensity: 0.35,
      });
    },
    get domeShell() {
      return getOrCreate('domeShell', 'dome', {
        albedo: '#e4ecf5',
        metallic: 0.25,
        roughness: 0.28,
      });
    },
  };
}

function attach(mesh: Mesh, parent: TransformNode, material: PBRMaterial, pos?: Vector3): Mesh {
  mesh.parent = parent;
  mesh.material = material;
  if (pos) {
    mesh.position.copyFrom(pos);
  }
  return mesh;
}

function buildReplicator(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  const p = new MachineParts(root);
  const { hull: white, darkMetal: iron, accentMetal: steel, cyanGlow: light } = m;
  const oxide = createMaterial(prefix + '_mat_oxide', scene, {
    albedo: '#e45414',
    metallic: 0.26,
    roughness: 0.49,
  });
  const face: Point = [Math.PI / 2, 0, 0];

  // A levelling skid carries the power pack, twin front service drawers and heat exchanger.
  for (const x of [-0.62, 0.62])
    for (const z of [-0.39, 0.39]) {
      p.drum(iron, [x, 0.047, z], 0.23, 0.094, 0.2, 8);
      p.drum(steel, [x, 0.118, z], 0.145, 0.06);
    }
  p.casing(iron, [0, 0.185, 0], [1.69, 0.14, 1.08]);
  p.casing(white, [0, 0.445, 0], [1.6, 0.43, 1.01], 0.084);
  for (const s of [-1, 1]) {
    p.casing(iron, [0, 0.448, s * 0.507], [1.29, 0.34, 0.035]);
    p.casing(steel, [-0.34, 0.45, s * 0.532], [0.52, 0.274, 0.022], 0.028);
    for (let i = 0; i < 7; i++)
      p.box(iron, [-0.555 + i * 0.071, 0.45, s * 0.546], [0.041, 0.18, 0.012], [0, 0, -0.25]);
    p.casing(white, [0.31, 0.45, s * 0.528], [0.61, 0.28, 0.024], 0.028);
    p.box(iron, [0.31, 0.5, s * 0.542], [0.41, 0.058, 0.02]);
    p.box(light, [0.31, 0.5, s * 0.556], [0.34, 0.016, 0.008]);
    for (const x of [-0.709, 0.709])
      p.casing(oxide, [x, 0.458, s * 0.51], [0.076, 0.338, 0.048], 0.02);
    for (let i = 0; i < 6; i++)
      p.box(iron, [s * 0.806, 0.46, -0.31 + i * 0.083], [0.024, 0.212, 0.047]);
    for (const x of [-0.592, 0.592])
      for (const y of [0.342, 0.552])
        p.drum(steel, [x, y, s * 0.552], 0.033, 0.023, 0.033, 6, face);
  }
  p.casing(iron, [0, 0.71, 0], [1.68, 0.122, 1.1], 0.045);
  p.box(steel, [0, 0.781, 0], [1.55, 0.034, 1.018]);

  // Indexed work bed, locating jaws and a partially fabricated flanged coupling.
  const bed = 0.248;
  p.drum(iron, [bed, 0.824, 0], 0.884, 0.082, 0.856, 24);
  p.drum(light, [bed, 0.868, 0], 0.804, 0.018, 0.804, 24);
  p.drum(steel, [bed, 0.899, 0], 0.762, 0.051, 0.762, 24);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6,
      x = Math.cos(a),
      z = Math.sin(a);
    p.box(iron, [bed + x * 0.283, 0.928, z * 0.283], [0.166, 0.009, 0.018], [0, -a, 0]);
    if (i % 3 === 0) {
      p.casing(iron, [bed + x * 0.342, 0.962, z * 0.342], [0.111, 0.078, 0.103], 0.014);
      p.drum(oxide, [bed + x * 0.342, 1.008, z * 0.342], 0.058, 0.019, 0.058, 6);
    }
  }
  p.drum(iron, [bed, 0.965, 0], 0.358, 0.08, 0.31, 16);
  p.drum(oxide, [bed, 1.052, 0], 0.221, 0.129, 0.21, 16);
  p.drum(steel, [bed, 1.127, 0], 0.282, 0.036, 0.282, 16);
  p.drum(iron, [bed, 1.151, 0], 0.16, 0.018, 0.16, 16);

  // A three-axis pick-and-place arm with opposed bearing covers, actuator and feed line.
  const shoulder: Point = [-0.54, 1.042, 0],
    elbow: Point = [-0.275, 1.784, 0],
    wrist: Point = [bed, 1.55, 0];
  p.drum(iron, [-0.54, 0.865, 0], 0.475, 0.134, 0.425, 16);
  p.drum(oxide, [-0.54, 0.958, 0], 0.39, 0.072);
  p.casing(oxide, [-0.4075, 1.413, 0], [0.226, 0.769, 0.219], 0.058, -0.343);
  p.casing(white, [-0.0135, 1.667, 0], [0.582, 0.201, 0.179], 0.05, -0.421);
  p.link(iron, [-0.717, 1.04, 0], [-0.414, 1.787, 0], 0.061);
  p.link(steel, [-0.717, 1.04, 0], [-0.535, 1.486, 0], 0.096);
  p.link(iron, [-0.72, 1.04, 0], shoulder, 0.075);
  p.link(iron, [-0.414, 1.787, 0], elbow, 0.075);
  for (const s of [-1, 1]) {
    p.casing(iron, [-0.4075, 1.413, s * 0.114], [0.097, 0.429, 0.021], 0.027, -0.343);
    p.casing(steel, [-0.4075, 1.413, s * 0.128], [0.036, 0.344, 0.014], 0.012, -0.343);
    p.casing(oxide, [-0.0135, 1.667, s * 0.092], [0.238, 0.063, 0.018], 0.017, -0.421);
  }
  for (const [x, y] of [shoulder, elbow, wrist]) {
    const radius = x === bed ? 0.109 : 0.155;
    p.drum(iron, [x, y, 0], radius * 2, 0.296, radius * 2, 18, face);
    for (const s of [-1, 1]) {
      p.drum(steel, [x, y, s * 0.155], radius * 1.68, 0.032, radius * 1.59, 16, face);
      p.drum(white, [x, y, s * 0.177], radius * 1.33, 0.028, radius * 1.25, 16, face);
      p.drum(iron, [x, y, s * 0.197], radius * 0.64, 0.019, radius * 0.64, 8, face);
      p.drum(light, [x, y, s * 0.209], radius * 0.35, 0.01, radius * 0.35, 12, face);
    }
  }
  const cable: Point[] = [
    [-0.313, 1.87, 0],
    [-0.235, 1.972, 0],
    [-0.08, 1.957, 0],
    [0.202, 1.818, 0],
    [bed, 1.599, 0],
  ];
  for (let i = 1; i < cable.length; i++) p.link(iron, cable[i - 1], cable[i], 0.039);
  p.drum(white, [bed, 1.427, 0], 0.202, 0.146, 0.209);
  p.drum(iron, [bed, 1.334, 0], 0.159, 0.058);
  p.drum(oxide, [bed, 1.277, 0], 0.055, 0.091, 0.146);
  p.drum(light, [bed, 1.225, 0], 0.048, 0.032);
  p.finish('forge');
}

function buildSolarArray(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  const p = new MachineParts(root);
  const { darkMetal: base, accentMetal: steel, hull, cyanGlow: light, solarCell: cell } = m;
  p.drum(base, [0, 0.09, 0], 1.25, 0.18, 0.93, 8);
  p.drum(steel, [0, 0.21, 0], 0.68, 0.08, 0.59);
  p.drum(base, [0, 0.375, 0], 0.385, 0.27, 0.34);
  p.drum(steel, [0, 1.131, 0], 0.25, 1.52, 0.18);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    p.drum(steel, [Math.cos(a) * 0.397, 0.204, Math.sin(a) * 0.397], 0.063, 0.052, 0.063, 6);
  }
  p.drum(base, [0, 1.49, 0], 0.34, 0.21);
  p.drum(light, [0, 1.492, 0], 0.355, 0.035);
  for (const s of [-1, 1]) {
    p.link(steel, [0, 1.26, 0], [s * 0.72, 1.839, 0.09], 0.083);
    p.link(base, [s * 0.37, 1.557, 0.045], [s * 0.715, 1.839, 0.09], 0.12);
  }
  p.finish('azimuth');
  const pivot = new TransformNode(prefix + '_panelPivot', scene);
  pivot.parent = root;
  pivot.position.set(0, 1.92, 0);
  pivot.rotation.x = 0.44;
  const rack = new MachineParts(pivot);
  rack.box(base, [0, 0, 0], [3.1, 0.077, 1.85]);
  rack.box(steel, [0, -0.066, 0], [2.93, 0.11, 0.18]);
  rack.drum(base, [0, -0.07, 0], 0.25, 0.61, 0.25, 12, [0, 0, Math.PI / 2]);
  for (const x of [-1.515, 0, 1.515]) {
    rack.box(hull, [x, 0.041, 0], [0.068, 0.095, 1.851]);
    rack.box(steel, [x * 0.71, -0.067, 0], [0.06, 0.09, 1.766]);
  }
  for (const z of [-0.899, 0.899]) rack.box(hull, [0, 0.05, z], [3.09, 0.061, 0.05]);
  // Two replaceable strings with exposed collector buses and fine cell divisions.
  for (const s of [-1, 1]) {
    rack.box(cell, [s * 0.759, 0.055, 0], [1.425, 0.041, 1.717]);
    for (let i = 1; i < 6; i++)
      rack.box(steel, [s * (0.0465 + i * 0.2375), 0.077, 0], [0.009, 0.005, 1.718]);
    for (let i = 1; i < 8; i++)
      rack.box(
        steel,
        [s * 0.759, 0.077, -0.8585 + i * 0.214625],
        [1.43, 0.005, i === 4 ? 0.018 : 0.007]
      );
    rack.box(base, [s * 0.567, -0.089, 0.518], [0.38, 0.105, 0.348]);
    for (let i = 0; i < 3; i++)
      rack.box(steel, [s * (0.443 + i * 0.118), -0.147, 0.518], [0.049, 0.025, 0.234]);
  }
  rack.finish('array');
}

function buildWindTurbine(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  const { darkMetal: base, accentMetal: steel, hull, cyanGlow: light, domeShell: shell } = m;
  const p = new MachineParts(root);
  p.drum(base, [0, 0.15, 0], 1.95, 0.3, 1.55, 8);
  p.drum(steel, [0, 0.38, 0], 0.96, 0.16, 0.78);
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4,
      x = Math.cos(angle),
      z = Math.sin(angle);
    p.drum(steel, [x * 0.602, 0.336, z * 0.602], 0.1, 0.076, 0.1, 6);
    p.link(base, [x * 0.38, 0.45, z * 0.38], [x * 0.252, 1, z * 0.252], 0.066, 0.074);
  }
  p.drum(shell, [0, 3.24, 0], 0.56, 5.6, 0.28, 16);
  for (const y of [1, 2.62, 4.34, 5.82]) {
    const diameter = 0.618 - y * 0.05;
    p.drum(steel, [0, y, 0], diameter, 0.102, diameter, 16);
    p.drum(base, [0, y + 0.06, 0], diameter - 0.016, 0.027, diameter - 0.016, 16);
  }
  p.drum(light, [0, 2.63, 0], 0.499, 0.033);
  p.casing(base, [0, 1.002, 0.23], [0.286, 0.868, 0.082], 0.062);
  p.casing(hull, [0, 1.002, 0.277], [0.242, 0.81, 0.043], 0.052);
  p.box(base, [0.063, 1.027, 0.308], [0.061, 0.054, 0.038]);
  // Split nacelle fairing, rear cooling intake and projecting wheel bearing.
  p.casing(hull, [0, 6.18, -0.1], [0.689, 0.619, 1.371], 0.117);
  p.casing(base, [0, 6.18, -0.796], [0.604, 0.52, 0.078], 0.096);
  for (let i = 0; i < 6; i++)
    p.box(steel, [0, 6.001 + i * 0.069, -0.84], [0.442, 0.032, 0.042], [0.25, 0, 0]);
  for (const x of [-0.338, 0.338]) {
    p.box(base, [x, 6.184, -0.3], [0.028, 0.242, 0.628]);
    for (let i = 0; i < 6; i++)
      p.box(steel, [x * 1.06, 6.186, -0.548 + i * 0.097], [0.046, 0.203, 0.038], [-0.245, 0, 0]);
  }
  p.drum(base, [0, 6.532, -0.57], 0.147, 0.121);
  p.drum(light, [0, 6.613, -0.57], 0.083, 0.067);
  p.drum(base, [0, 6.18, 0.573], 0.55, 0.208, 0.47, 16, [Math.PI / 2, 0, 0]);
  p.finish('tower');

  const rotorHub = new TransformNode(prefix + '_rotorHub', scene);
  rotorHub.parent = root;
  rotorHub.position.set(0, 6.18, 0.66);
  const rotor = new MachineParts(rotorHub);
  const face: Point = [Math.PI / 2, 0, 0];
  rotor.drum(steel, [0, 0, 0.029], 0.472, 0.126, 0.489, 18, face);
  rotor.drum(light, [0, 0, 0.101], 0.452, 0.028, 0.45, 18, face);
  rotor.drum(hull, [0, 0, 0.226], 0.431, 0.228, 0.168, 18, face);
  const oxide = createMaterial(prefix + '_mat_safety', scene, {
    albedo: '#ea5713',
    metallic: 0.21,
    roughness: 0.42,
  });
  for (let i = 0; i < 3; i++) {
    const angle = (i * Math.PI * 2) / 3;
    const x = -Math.sin(angle),
      y = Math.cos(angle);
    rotor.link(base, [x * 0.12, y * 0.12, 0], [x * 0.486, y * 0.486, 0], 0.137);
    rotor.link(steel, [x * 0.302, y * 0.302, 0], [x * 0.369, y * 0.369, 0], 0.18);
    rotor.foil(hull, angle, 0.383, 2.079, 0.298, 0.138);
    rotor.foil(oxide, angle, 2.079, 2.239, 0.138, 0.119);
    rotor.foil(hull, angle, 2.239, 2.445, 0.119, 0.082);
  }
  rotor.finish('airfoil');
  const observer = scene.onBeforeRenderObservable.add(() => {
    const elapsed = scene.getEngine().getDeltaTime();
    rotorHub.rotation.z += Math.min(elapsed > 0 ? elapsed : 16.67, 100) * 0.00115;
  });
  root.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(observer));
}

function buildPowerPylon(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  const { darkMetal: base, accentMetal: steel, hull, cyanGlow: light } = m;
  const p = new MachineParts(root);
  p.drum(base, [0, 0.12, 0], 1.45, 0.24, 1.15, 8);
  p.drum(steel, [0, 0.294, 0], 0.73, 0.147, 0.661, 8);
  p.drum(steel, [0, 2.391, 0], 0.448, 4.3, 0.211, 8);
  for (const y of [0.55, 2.1, 3.276, 4.384])
    p.drum(base, [0, y, 0], 0.521 - 0.056 * y, 0.118, undefined, 8);
  p.casing(hull, [0, 1.033, 0.214], [0.526, 0.703, 0.275], 0.059);
  p.casing(base, [0, 1.033, 0.365], [0.441, 0.58, 0.035], 0.041);
  for (let i = 0; i < 4; i++) p.box(steel, [0, 0.863 + i * 0.067, 0.39], [0.318, 0.028, 0.032]);
  p.box(light, [0, 1.209, 0.39], [0.268, 0.033, 0.022]);
  for (const s of [-1, 1]) {
    p.link(base, [0.158 * s, 1.127, 0.21], [0.156 * s, 3.897, 0.114], 0.052);
    p.link(steel, [0, 3.283, 0], [0.96 * s, 3.904, 0], 0.088, 0.126);
    p.box(base, [0, 3.92, 0.096 * s], [2.2, 0.139, 0.068]);
    p.box(steel, [s * 0.64, 3.924, 0], [0.086, 0.124, 0.19]);
  }
  p.finish('relay');
  // Three isolated terminals with stacked porcelain skirts, conductors and collar lamps.
  const terminals = new TransformNode(prefix + '_terminals', scene);
  terminals.parent = root;
  const crown = new MachineParts(terminals);
  for (const x of [-1.02, 0, 1.02]) {
    const y = x === 0 ? 4.492 : 3.952;
    crown.box(base, [x, y, 0], [0.216, 0.128, 0.28]);
    crown.drum(steel, [x, y + 0.191, 0], 0.093, 0.361);
    for (let i = 0; i < 3; i++)
      crown.drum(hull, [x, y + 0.092 + i * 0.074, 0], 0.234, 0.048, 0.158);
    crown.drum(light, [x, y + 0.299, 0], 0.139, 0.047);
    crown.drum(base, [x, y + 0.357, 0], 0.166, 0.078);
  }
  crown.finish('insulatorNode');
}

function buildHabitatDome(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials,
  commons = false
): void {
  // All dimensions in metres. Keep the 0.36 deck, two 0.34-offset crew lanes
  // and the +Z threshold aligned with CrewRoute and the movable bay layout.
  const signal = commons ? m.amberGlow : m.cyanGlow;
  const shellRadius = 2.8;
  const spring = 1.32;
  const lintel = 2.445;
  const opening = 0.82;
  const p = new MachineParts(root);
  addEntranceAnchor(
    root,
    prefix,
    { x: 0, y: 0.36, z: 3.54 },
    commons ? 'Commons entrance' : 'Habitat entrance'
  );
  const tube = (part: string, material: PBRMaterial, path: Vector3[], radius: number) => {
    const mesh = MeshBuilder.CreateTube(
      prefix + '_' + part,
      { path, radius, tessellation: 5 },
      scene
    );
    // Match the vertex-colour layout of the adjoining static alloy batches.
    mesh.setVerticesData('color', new Float32Array(mesh.getTotalVertices() * 4).fill(1));
    attach(mesh, root, material);
  };
  const radial = (radius: number, y: number, angle: number) =>
    new Vector3(radius * Math.sin(angle), y, radius * Math.cos(angle));
  const radiusAt = (y: number) => Math.sqrt(shellRadius ** 2 - Math.max(0, y - spring) ** 2);

  // Load-bearing skirt with a recessed gasket and a light ceramic rim.
  p.drum(m.darkMetal, [0, 0.18, 0], 6.2, 0.36, 6.2, 32);
  p.drum(m.accentMetal, [0, 0.13, 0], 6.24, 0.09, 6.24, 32);
  p.drum(m.hull, [0, 0.303, 0], 6.26, 0.065, 6.26, 32);

  const glass = createMaterial(prefix + '_habitatGlass', scene, {
    albedo: '#95d4ee',
    metallic: 0.12,
    roughness: 0.32,
    alpha: 0.23,
  });
  glass.useRadianceOverAlpha = false;
  glass.useSpecularOverAlpha = false;
  // A constant-width doorway through both the vertical glazing and the curved
  // shoulder. A full hemisphere here would intersect an entering crew's helmets.
  function arc(y: number) {
    const r = radiusAt(y),
      start = Math.asin(opening / r);
    return Array.from({ length: 41 }, (_, i) =>
      radial(r, y, start + ((Math.PI * 2 - 2 * start) * i) / 40)
    );
  }
  const pathArray = [0.36, spring, 1.68, 2.04, lintel].map(arc);
  attach(MeshBuilder.CreateRibbon(prefix + '_window', { pathArray }, scene), root, glass);
  attach(
    MeshBuilder.CreateSphere(
      prefix + '_dome',
      {
        diameter: shellRadius * 2,
        segments: 16,
        slice: Math.acos((lintel - spring) / shellRadius) / Math.PI,
      },
      scene
    ),
    root,
    glass,
    new Vector3(0, spring, 0)
  );
  tube('sill', m.accentMetal, arc(0.405), 0.054);
  tube('pressureSeal', m.darkMetal, arc(spring), 0.056);
  // Capture both glass edges in the same continuous compression hoop.
  const hoop = Array.from({ length: 41 }, (_, i) =>
    radial(radiusAt(lintel), lintel, (Math.PI * i) / 20)
  );
  tube('upperSeal', m.accentMetal, hoop, 0.044);

  for (let i = 0; i < 8; i++) {
    const yaw = ((i + 0.5) * Math.PI) / 4;
    const outward = (
      material: PBRMaterial,
      w: number,
      h: number,
      d: number,
      r: number,
      y: number
    ) => p.box(material, [r * Math.sin(yaw), y, r * Math.cos(yaw)], [w, h, d], [0, yaw, 0]);
    // Each arch runs from the supported deck to the cupola flange.
    const rib = [radial(shellRadius, 0.4, yaw)];
    for (let k = 0; k <= 11; k++) {
      const a = (k * 1.34) / 11;
      rib.push(radial(shellRadius * Math.cos(a), spring + shellRadius * Math.sin(a), yaw));
    }
    tube('rib' + i, m.hull, rib, 0.055);
    outward(m.darkMetal, 0.31, 0.27, 0.32, 2.91, 0.49);
    outward(m.accentMetal, 0.24, 0.18, 0.21, 2.82, spring);
    // Opposing life-support cassettes on the aft quarters. Inset louvres
    // face away from the windows and the pipe lands on the pressure rib.
    if (i !== 2 && i !== 5) continue;
    outward(m.hull, 0.78, 1.21, 0.48, 3.0, 0.965);
    outward(m.darkMetal, 0.62, 0.62, 0.045, 3.249, 1.13);
    for (let k = 0; k < 5; k++) outward(m.accentMetal, 0.55, 0.04, 0.08, 3.286, 0.93 + k * 0.1);
    outward(m.accentMetal, 0.62, 0.29, 0.04, 3.24, 0.603);
    outward(signal, 0.15, 0.03, 0.022, 3.265, 0.65);
    tube(
      'coolant' + i,
      m.darkMetal,
      [
        radial(3.07, 1.54, yaw),
        radial(3.07, 1.8, yaw),
        radial(2.97, 1.9, yaw),
        radial(radiusAt(1.9), 1.9, yaw),
      ],
      0.061
    );
  }

  // Flanged vent housing and protected beacon. The commons has a wider amber
  // lantern to distinguish it from the smaller blue residential transponder.
  p.drum(m.accentMetal, [0, 4.01, 0], 1.52, 0.1, 1.52, 20);
  p.drum(m.darkMetal, [0, 4.1, 0], 1.28, 0.08, 1.28, 20);
  p.drum(signal, [0, 4.19, 0], commons ? 1.18 : 0.73, 0.1, commons ? 1.18 : 0.73, 20);
  p.drum(m.hull, [0, 4.275, 0], commons ? 1.27 : 0.85, 0.07, commons ? 1.15 : 0.73, 20);
  // Three suspended spreaders support the concentric ceiling lights at
  // the 2.63 m height above the deck used by furnishHabitat.
  for (let i = 0; i < 3; i++) {
    const yaw = i * ((Math.PI * 2) / 3);
    tube(
      'hanger' + i,
      m.darkMetal,
      [radial(0.48, 3.99, yaw), radial(0.42, 2.99, yaw), radial(1.25, 2.99, yaw)],
      0.016
    );
  }
  if (commons) {
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      p.box(
        m.darkMetal,
        [0.59 * Math.sin(a), 4.19, 0.59 * Math.cos(a)],
        [0.052, 0.11, 0.061],
        [0, a, 0]
      );
    }
  }

  // Pressure frame with replaceable seals, twin latch housings and recessed guides.
  for (const side of [-1, 1]) {
    p.box(m.hull, [side * 0.88, 1.2, 2.75], [0.195, 2.4, 1.5]);
    p.box(m.darkMetal, [side * 0.864, 1.185, 3.49], [0.175, 2.37, 0.08]);
    p.box(signal, [side * 0.825, 1.32, 3.538], [0.038, 1.64, 0.024]);
    // Outboard isolation panel, telltale and folded handhold.
    p.box(m.darkMetal, [side * 0.99, 1.27, 3.12], [0.06, 1.53, 0.49]);
    p.box(m.accentMetal, [side * 1.031, 1.63, 3.12], [0.048, 0.58, 0.38]);
    p.box(signal, [side * 1.057, 1.72, 3.12], [0.014, 0.046, 0.19]);
    tube(
      'grab' + side,
      m.hull,
      [
        new Vector3(side * 1.004, 0.72, 3.12),
        new Vector3(side * 1.115, 0.78, 3.12),
        new Vector3(side * 1.115, 1.18, 3.12),
        new Vector3(side * 1.004, 1.24, 3.12),
      ],
      0.027
    );
    for (const height of [0.6, 2.04]) {
      p.box(m.accentMetal, [side * 0.913, height, 3.538], [0.11, 0.19, 0.064]);
    }
  }
  p.casing(m.darkMetal, [0, 2.465, 2.77], [1.97, 0.15, 1.56], 0.04);
  p.casing(m.hull, [0, 2.552, 3.31], [2.0, 0.105, 0.41], 0.04);
  p.box(signal, [0, 2.44, 3.54], [commons ? 1.42 : 0.84, 0.045, 0.033]);

  // Recessed stair treads approximate the crew's smooth approach. The outer
  // step ends at z=3.60 and stays inside the 3.7 m circular foundation.
  for (let i = 0; i < 3; i++) {
    const height = 0.299 - 0.095 * i;
    const z = 3.19 + i * 0.16;
    p.box(m.darkMetal, [0, height / 2, i ? z : z - 0.06], [1.54, height, i ? 0.18 : 0.3]);
    p.box(m.accentMetal, [0, height + 0.009, z], [1.5, 0.022, 0.142]);
  }
  p.finish('habitat');
  furnishHabitat(root);
}

function buildWaterExtractor(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  const p = new MachineParts(root);
  const { darkMetal: base, accentMetal: steel, hull, cyanGlow: light } = m;
  const safety = createMaterial(prefix + '_mat_safety', scene, {
    albedo: '#ed6516',
    metallic: 0.3,
    roughness: 0.46,
  });
  p.drum(base, [0, 0.11, 0], 2.7, 0.22, 2.58, 8);
  p.drum(steel, [0, 0.236, 0], 2.364, 0.052, 2.342, 8);
  // Offset the derrick so that none of its braces penetrate the pressure vessel.
  const axis = -0.378;
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const foot: Point = [axis + 0.423 * x, 0.25, 0.51 * z],
        top: Point = [axis + 0.192 * x, 3.08, 0.214 * z];
      p.link(steel, foot, top, 0.124, 0.128);
      p.box(base, [foot[0], 0.332, foot[2]], [0.252, 0.166, 0.246]);
      p.box(safety, [foot[0], 0.412, foot[2]], [0.189, 0.043, 0.197]);
    }
  for (let i = 0; i < 4; i++) {
    const y = 0.393 + i * 0.665;
    const dx = 0.415 - i * 0.054,
      dz = 0.494 - i * 0.07,
      s = i % 2 ? 1 : -1;
    for (const side of [-1, 1]) {
      p.link(base, [axis - dx, y, dz * side], [axis + dx, y, dz * side], 0.07, 0.09);
      p.link(
        steel,
        [axis + dx * s, y, dz * side],
        [axis - (dx - 0.054) * s, y + 0.665, (dz - 0.07) * side],
        0.055,
        0.061
      );
    }
    p.link(base, [axis - dx, y, dz], [axis - dx, y, -dz], 0.07, 0.075);
  }
  p.casing(base, [axis, 3.144, 0], [0.743, 0.241, 0.709]);
  p.casing(safety, [axis, 3.267, 0], [0.654, 0.091, 0.623], 0.038);
  p.drum(base, [axis, 0.407, 0], 0.554, 0.302, 0.481);
  p.drum(hull, [axis, 1.711, 0], 0.225, 2.738);
  for (const y of [0.61, 1.38, 2.191, 2.909]) {
    p.drum(base, [axis, y, 0], 0.349, 0.166);
    p.drum(safety, [axis, y, 0], 0.36, 0.045);
  }
  // Condenser body with formed end caps, retainers, sight gauge and riser pipe.
  const tx = 0.684;
  p.drum(base, [tx, 0.36, 0], 0.858, 0.218, 0.72, 18);
  p.drum(steel, [tx, 0.524, 0], 0.698, 0.139, 0.857, 18);
  p.drum(hull, [tx, 1.322, 0], 0.856, 1.473, 0.856, 18);
  p.drum(steel, [tx, 2.141, 0], 0.859, 0.179, 0.483, 18);
  for (const y of [0.679, 1.921]) p.drum(base, [tx, y, 0], 0.885, 0.097, 0.885, 18);
  for (const z of [-1, 1]) {
    p.casing(base, [tx, 1.302, 0.427 * z], [0.141, 1.252, 0.071]);
    p.box(light, [tx, 1.249, 0.465 * z], [0.054, 0.905, 0.013]);
    for (let i = 0; i < 7; i++)
      p.box(steel, [tx + 0.053, 0.829 + i * 0.161, 0.469 * z], [0.059, 0.021, 0.016]);
  }
  p.drum(base, [tx, 2.257, 0], 0.299, 0.132);
  p.link(steel, [tx, 2.297, 0], [tx, 2.654, 0], 0.131);
  p.link(steel, [tx, 2.609, 0], [axis, 2.609, 0], 0.126);
  for (const x of [tx, 0.318, 0.058])
    p.link(safety, [x - 0.03, 2.613, 0], [x + 0.03, 2.613, 0], 0.171);
  p.finish('condenser');
}

function buildMossSeeder(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  const p = new MachineParts(root);
  const { darkMetal: base, accentMetal: steel, hull, greenGlow: light } = m;
  const culture = createMaterial(prefix + '_mat_culture', scene, {
    albedo: '#22734e',
    metallic: 0.066,
    roughness: 0.27,
    emissive: '#124629',
    emissiveIntensity: 0.41,
  });
  p.drum(base, [0, 0.1, 0], 2.3, 0.2, 2.15, 8);
  p.drum(steel, [0, 0.236, 0], 1.799, 0.091, 1.668, 8);
  p.drum(base, [0, 0.544, 0], 1.139, 0.565, 0.966, 16);
  p.drum(hull, [0, 0.993, 0], 1.124, 0.362, 0.943, 16);
  p.drum(base, [0, 1.212, 0], 1.063, 0.143, 1.033, 16);
  p.drum(light, [0, 1.291, 0], 0.919, 0.044, undefined, 16);
  p.drum(culture, [0, 1.686, 0], 0.829, 0.787, 0.829, 20);
  p.drum(base, [0, 2.113, 0], 0.974, 0.13, 0.896, 16);
  p.drum(hull, [0, 2.215, 0], 0.823, 0.132, 0.595, 16);
  p.drum(base, [0, 2.336, 0], 0.536, 0.129, 0.446);
  p.drum(light, [0, 2.422, 0], 0.321, 0.056);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4,
      x = Math.sin(a),
      z = Math.cos(a);
    // Guard cage and removable nutrient reservoirs.
    p.drum(steel, [0.422 * x, 1.682, 0.422 * z], 0.061, 0.836, undefined, 8);
    p.box(hull, [0.517 * x, 0.546, 0.517 * z], [0.288, 0.45, 0.149], [0, a, 0]);
    p.box(base, [0.599 * x, 0.539, 0.599 * z], [0.187, 0.299, 0.039], [0, a, 0]);
    if (!(i % 2)) {
      p.drum(steel, [0.746 * x, 0.498, 0.746 * z], 0.22, 0.452, undefined, 10);
      p.drum(base, [0.746 * x, 0.737, 0.746 * z], 0.24, 0.068);
      p.drum(light, [0.746 * x, 0.779, 0.746 * z], 0.128, 0.028);
      continue;
    }
    // Radial feed line, lower diagonal stay and replaceable downward-facing spray tip.
    p.link(steel, [0.219 * x, 2.225, 0.219 * z], [1.09 * x, 2.225, 1.09 * z], 0.087);
    p.link(base, [0.42 * x, 2.105, 0.42 * z], [0.931 * x, 2.225, 0.931 * z], 0.055);
    p.drum(base, [1.071 * x, 2.197, 1.071 * z], 0.178, 0.169, 0.14, 8);
    p.drum(hull, [1.071 * x, 2.088, 1.071 * z], 0.22, 0.079, 0.124, 10);
    p.drum(light, [1.071 * x, 2.034, 1.071 * z], 0.122, 0.034, undefined, 8);
  }
  for (const y of [1.474, 1.722, 1.924]) p.drum(light, [0, y, 0], 0.84, 0.022, 0.84, 20);
  p.finish('culture');
}

function buildGeneric(
  root: TransformNode,
  prefix: string,
  scene: Scene,
  m: PaletteMaterials
): void {
  // Base skids (y: 0 -> 0.14)
  attach(
    MeshBuilder.CreateBox(`${prefix}_skidL`, { width: 0.28, height: 0.14, depth: 1.45 }, scene),
    root,
    m.darkMetal,
    new Vector3(-0.72, 0.07, 0)
  );
  attach(
    MeshBuilder.CreateBox(`${prefix}_skidR`, { width: 0.28, height: 0.14, depth: 1.45 }, scene),
    root,
    m.darkMetal,
    new Vector3(0.72, 0.07, 0)
  );

  // Main modular colony crate (y: 0.14 -> 1.38)
  attach(
    MeshBuilder.CreateBox(`${prefix}_body`, { width: 1.8, height: 1.24, depth: 1.4 }, scene),
    root,
    m.hull,
    new Vector3(0, 0.76, 0)
  );

  // Top reinforcement cap
  attach(
    MeshBuilder.CreateBox(`${prefix}_top`, { width: 1.88, height: 0.14, depth: 1.48 }, scene),
    root,
    m.accentMetal,
    new Vector3(0, 1.42, 0)
  );

  // Front status strip
  attach(
    MeshBuilder.CreateBox(`${prefix}_strip`, { width: 1.1, height: 0.1, depth: 0.06 }, scene),
    root,
    m.cyanGlow,
    new Vector3(0, 1.02, 0.71)
  );
}

// Four removable membrane cartridges feed the staggered exhaust stacks.
function atmosphericExchange(root: TransformNode, m: PaletteMaterials) {
  const p = new MachineParts(root);
  const { hull, darkMetal: frame, accentMetal: steel, cyanGlow: cyan, greenGlow: green } = m;
  for (const x of [-1.43, 1.43]) {
    p.casing(frame, [x, 0.09, 0], [0.44, 0.18, 2.61], 0.06);
    for (const z of [-1.07, 1.07]) p.drum(steel, [x, 0.21, z], 0.3, 0.19);
  }
  p.casing(steel, [0, 0.35, 0], [3.75, 0.24, 2.36], 0.09);
  p.casing(frame, [0, 0.58, 0], [3.53, 0.28, 2.18], 0.1);
  for (const x of [-1.21, 0, 1.21]) {
    const height = x ? 2.72 : 3.48;
    const z = x ? -0.09 : -0.54;
    p.drum(hull, [x, (height + 0.35) / 2, z], 1, height - 0.93, 1, 20);
    p.drum(frame, [x, 0.88, z], 1.09, 0.38, 1.09, 20);
    p.drum(steel, [x, height - 0.63, z], 1.08, 0.13, 1.08, 20);
    p.drum(green, [x, height - 0.51, z], 1.05, 0.09, 1.05, 20);
    p.drum(frame, [x, height - 0.29, z], 1.05, 0.35, 1.21, 20);
    p.drum(steel, [x, height - 0.07, z], 1.23, 0.12, 1.23, 20);
    p.drum(frame, [x, height - 0.01, z], 1.08, 0.02, 1.08, 20);
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5;
      p.box(
        steel,
        [x + Math.sin(a) * 0.31, height + 0.03, z + Math.cos(a) * 0.31],
        [0.11, 0.045, 0.39],
        [0, a + 0.25, 0.36]
      );
    }
    p.drum(hull, [x, height + 0.042, z], 0.3, 0.11, 0.22);
  }
  for (const side of [-1, 1] as const) {
    const x = side * 0.7;
    p.link(steel, [x, 1.35, 0.42], [x, 2.42, 0.42], 0.15);
    p.elbow(steel, [side * 0.48, 2.42, 0.42], side, 0.22, 0.15);
    p.link(steel, [side * 0.48, 2.64, 0.42], [side * 0.19, 2.64, 0.42], 0.15);
    p.link(steel, [side * 0.2, 2.64, 0.48], [side * 0.2, 2.64, -0.25], 0.15);
  }
  p.casing(hull, [0, 1.23, 0.78], [2.81, 1.35, 0.72], 0.14);
  p.casing(frame, [0, 1.24, 1.12], [2.54, 1.11, 0.21], 0.1);
  for (const x of [-0.87, -0.29, 0.29, 0.87]) {
    p.casing(steel, [x, 1.23, 1.25], [0.49, 0.96, 0.17], 0.06);
    for (let i = 0; i < 6; i++) p.box(frame, [x, 0.88 + i * 0.11, 1.34], [0.39, 0.058, 0.045]);
    p.box(cyan, [x, 1.59, 1.34], [0.29, 0.053, 0.042]);
  }
  p.finish('exchange');
}

function biologyStation(root: TransformNode, lab: boolean, m: PaletteMaterials) {
  const p = new MachineParts(root);
  const {
    hull,
    darkMetal: frame,
    accentMetal: steel,
    greenGlow: green,
    cyanGlow: cyan,
    domeShell: glass,
  } = m;
  if (lab) {
    // White pressure hull, ribbed roof and three illuminated sample wells.
    p.drum(frame, [0, 0.18, 0], 8, 0.36, 7.8, 12);
    p.drum(hull, [0, 1.79, 0], 7.4, 3, 7, 12);
    p.drum(frame, [0, 2.07, 0], 7.37, 1.25, 7.37, 12);
    p.drum(cyan, [0, 2.66, 0], 7.43, 0.069, 7.43, 12);
    p.drum(steel, [0, 3.27, 0], 7.91, 0.21, 7.66, 12);
    p.drum(hull, [0, 3.62, 0], 7.7, 0.56, 5.3, 12);
    for (let i = 0; i < 12; i++) {
      const a = ((i + 0.5) * Math.PI) / 6;
      p.box(hull, [Math.sin(a) * 3.65, 1.83, Math.cos(a) * 3.65], [0.21, 2.97, 0.25], [0, a, 0]);
    }
    for (const x of [-1.45, 0, 1.45]) {
      p.drum(frame, [x, 3.98, 0], 1.19, 0.21);
      p.drum(glass, [x, 4.7, 0], 1.08, 1.34, 1.08, 24);
      p.drum(green, [x, 4.68, 0], 0.58, 0.99, 0.31, 12);
      p.drum(steel, [x, 5.4, 0], 1.18, 0.17);
      p.drum(cyan, [x, 5.52, 0], 0.82, 0.08);
    }
    p.casing(steel, [0, 1.44, 3.63], [2.14, 2.83, 0.68], 0.28);
    p.casing(frame, [0, 1.39, 4], [1.68, 2.47, 0.14], 0.21);
    for (const s of [-1, 1]) {
      p.casing(hull, [s * 0.36, 1.4, 4.1], [0.68, 2.23, 0.08], 0.11);
      p.box(green, [s * 0.36, 1.92, 4.16], [0.64, 0.27, 0.05]);
    }
    p.box(steel, [0, 0.072, 4.21], [2.1, 0.144, 0.57]);
    // Exterior seed station, part of the lab's pickable machine assembly.
    p.casing(frame, [1.79, 0.68, 3.32], [1.19, 1.19, 0.85], 0.12);
    p.casing(hull, [1.79, 1.14, 3.52], [1.35, 0.19, 0.91], 0.08);
    p.casing(steel, [1.79, 1.65, 3.28], [1.23, 0.91, 0.18], 0.1);
    p.box(frame, [1.79, 1.68, 3.38], [1.1, 0.65, 0.04]);
    p.box(cyan, [1.79, 1.69, 3.41], [0.018, 0.43, 0.015]);
    for (const s of [-1, 1]) {
      p.box(green, [1.79 + 0.092 * s, 1.73 + s * 0.07, 3.41], [0.21, 0.09, 0.02], [0, 0, s * 0.53]);
      const x = 1.79 + 0.4 * s;
      p.drum(frame, [x, 1.26, 3.69], 0.32, 0.07);
      p.drum(glass, [x, 1.47, 3.69], 0.26, 0.36);
      const light = s < 0 ? green : cyan;
      p.drum(light, [x, 1.6, 3.69], 0.27, 0.031);
      p.box(frame, [x, 1.435, 3.818], [0.076, 0.197, 0.02]);
      p.box(light, [x, 1.416, 3.831], [0.038, 0.118, 0.008]);
      for (let k = 0; k < 4; k++)
        p.box(light, [x, 1.89 - k * 0.035, 3.41], [0.115 + 0.04 * Math.cos(k + s), 0.012, 0.008]);
      p.drum(steel, [x, 1.67, 3.69], 0.29, 0.06);
    }
    for (const x of [1.66, 1.79, 1.92]) {
      p.drum(frame, [x, 1.28, 3.83], 0.1, 0.09);
      p.box(cyan, [x, 1.327, 3.845], [0.009, 0.006, 0.048]);
    }
  } else {
    p.casing(frame, [0, 0.18, 0], [3.7, 0.36, 2.76]);
    for (const x of [-0.89, 0.89]) {
      p.drum(steel, [x, 1.38, 0], 1.58, 2.1, 1.58, 16);
      p.drum(hull, [x, 1.36, 0], 1.64, 1.33, 1.64, 16);
      for (const y of [0.68, 2.06, 2.32]) p.drum(green, [x, y, 0], 1.65, 0.075, 1.65, 16);
      p.drum(frame, [x, 2.58, 0], 1.64, 0.36, 0.84);
      p.link(steel, [x, 2.63, 0], [x, 3, 0], 0.24);
      p.link(steel, [x, 3, 0], [0, 3, 0], 0.24);
    }
    p.casing(hull, [0, 0.98, 1], [1.6, 1.22, 1]);
    p.casing(frame, [0, 1.1, 1.53], [1.2, 0.78, 0.14]);
    for (let i = 0; i < 5; i++)
      p.box(green, [(i - 2) * 0.21, 1.04, 1.61], [0.13, 0.15 + 0.08 * i, 0.055]);
  }
  p.finish(lab ? 'culture' : 'reclaimer');
}

/**
 * Builds authored procedural sci-fi colony geometry. Gameplay uses
 * createBuildingModel to align its actual bounds with the supporting surface.
 */
export function createProceduralBuilding(
  preset: ProceduralBuildingPreset,
  namePrefix: string,
  scene: Scene,
  lineage?: Lineage
): TransformNode {
  const root = new TransformNode(`${namePrefix}_root`, scene);
  const palette = createPalette(namePrefix, scene);

  switch (preset) {
    case 'refinery':
      buildRefinery(root, palette);
      break;
    case 'moxie':
    case 'sabatier':
      buildAtmospheric(root, preset, palette);
      break;
    case 'atmosphere_exchange':
      atmosphericExchange(root, palette);
      break;
    case 'biology_lab':
    case 'soil_reclaimer':
      biologyStation(root, preset === 'biology_lab', palette);
      break;
    case 'mycelium_bed':
      buildBed(root);
      break;
    case 'living_dome':
      models.set(root, buildLivingDome(root, lineage));
      break;
    case 'mycelium_dome':
      buildMyceliumDome(root, namePrefix);
      break;
    case 'residential_tower':
    case 'industrial_factory':
      buildArcology(root, namePrefix, preset);
      break;
    case 'terrain_pad':
    case 'rover_pad':
    case 'storage_depot':
    case 'water_tank':
    case 'hydroponics':
    case 'pipe_joint':
    case 'polar_harvester':
    case 'air_terminal':
    case 'carbon_vault':
    case 'solar_mirror':
    case 'landing_pad':
      buildIndustrial(root, namePrefix, preset);
      break;
    case 'excavator':
      buildBackhoe(root, namePrefix, palette.hull, palette.darkMetal);
      {
        const crawler = new TransformNode(namePrefix + '_crawler', scene);
        crawler.parent = root;
        buildIndustrial(crawler, namePrefix, preset);
        const chuck = new TransformNode(namePrefix + '_chuck', scene);
        chuck.parent = crawler;
        chuck.position.set(0, 2.48, 1.45);
        buildIndustrial(chuck, chuck.name, 'chuck');
        const auger = new TransformNode(namePrefix + '_auger_drive', scene);
        auger.parent = root;
        auger.position.set(0, 0.7, 1.45);
        auger.metadata = { machineMechanism: 'excavation-auger' };
        deferAuger(auger, () => {
          attach(
            MeshBuilder.CreateCylinder(
              namePrefix + '_drill',
              { diameter: 0.7, height: 1.3, tessellation: 24 },
              scene
            ),
            auger,
            palette.darkMetal
          );
          // One continuous screw flight. Teeth meet the edge at 1.25-turn intervals.
          const pathArray = [0.335, 0.466].map((radius) =>
            Array.from({ length: 81 }, (_, step) => {
              const angle = (step * Math.PI) / 8;
              return new Vector3(
                Math.sin(angle) * radius,
                -0.4 + step * 0.0125,
                Math.cos(angle) * radius
              );
            })
          );
          attach(
            MeshBuilder.CreateRibbon(
              namePrefix + '_flight',
              { pathArray, sideOrientation: Mesh.DOUBLESIDE },
              scene
            ),
            auger,
            palette.hull
          );
          for (const [i, y] of [0.3, 0.55, 0.8, 1.05].entries()) {
            // Offset cutting teeth make angular movement legible from any side.
            const angle = (i * Math.PI) / 2;
            const tooth = attach(
              MeshBuilder.CreateBox(
                namePrefix + '_cutting_tooth_' + i,
                { width: 0.16, height: 0.14, depth: 0.24 },
                scene
              ),
              auger,
              palette.accentMetal,
              new Vector3(Math.sin(angle) * 0.39, y - 0.7, Math.cos(angle) * 0.39)
            );
            tooth.rotation.y = angle;
          }
        });
      }
      break;
    case 'hauler':
      buildWheels(root, namePrefix);
      buildIndustrial(root, namePrefix, preset);
      break;
    case 'commons':
      buildHabitatDome(root, namePrefix, scene, palette, true);
      break;
    case 'replicator':
      buildReplicator(root, namePrefix, scene, palette);
      break;
    case 'solar_array':
      buildSolarArray(root, namePrefix, scene, palette);
      break;
    case 'wind_turbine':
      buildWindTurbine(root, namePrefix, scene, palette);
      break;
    case 'power_pylon':
      buildPowerPylon(root, namePrefix, scene, palette);
      break;
    case 'habitat_dome':
      buildHabitatDome(root, namePrefix, scene, palette);
      break;
    case 'water_extractor':
      buildWaterExtractor(root, namePrefix, scene, palette);
      break;
    case 'moss_seeder':
      buildMossSeeder(root, namePrefix, scene, palette);
      break;
    case 'generic':
    default:
      buildGeneric(root, namePrefix, scene, palette);
      break;
  }

  batchStaticParts(root);
  return root;
}
