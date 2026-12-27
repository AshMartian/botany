import { buildIndustrial } from '@/models/building/IndustrialModels';
import { MachineParts } from '@/models/building/MachineParts';
import type { IconGenerationSource } from '@/models/inventory/ItemIconRegistry';
import { createOreModel } from '@/models/inventory/OreModels';
// src/tools/iconStudioModels.ts
import {
  Scene,
  TransformNode,
  MeshBuilder,
  PBRMaterial,
  Color3,
  Vector3,
  Mesh,
  Curve3,
  DynamicTexture,
  RawTexture,
  Texture,
} from '@babylonjs/core';

import { detailSurface } from '@/models/scene/SurfaceMaterials';

function makePBR(
  name: string,
  scene: Scene,
  opts: {
    albedo: string;
    metallic?: number;
    roughness?: number;
    emissive?: string;
    emissiveIntensity?: number;
    alpha?: number;
  }
): PBRMaterial {
  const mat = new PBRMaterial(name, scene);
  mat.albedoColor = Color3.FromHexString(opts.albedo);
  mat.metallic = opts.metallic ?? 0.6;
  mat.roughness = opts.roughness ?? 0.32;
  if (opts.emissive) {
    mat.emissiveColor = Color3.FromHexString(opts.emissive);
    mat.emissiveIntensity = opts.emissiveIntensity ?? 1.2;
  }
  if (opts.alpha !== undefined && opts.alpha < 1) {
    mat.alpha = opts.alpha;
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  }
  return mat;
}

/**
 * High-craft 3D PBR studio props rendered in the Icon Studio photo-booth
 * to produce pure-black-background game icons matching the starter item art.
 */
export function createStudioProp(
  propId: Extract<IconGenerationSource, { kind: 'studio-prop' }>['propId'],
  scene: Scene
): TransformNode {
  if (propId === 'iron_ore' || propId === 'silica_ore')
    return createOreModel(propId, `studio_${propId}`, scene);
  const root = new TransformNode(`studio_${propId}`, scene);

  if (propId === 'silicon') {
    // Crystalline dark-silver silicon cluster with bright cyan-violet glints
    const crystalMat = makePBR('siliconCrystalMat', scene, {
      albedo: '#c7ddf5',
      metallic: 0.72,
      roughness: 0.16,
      emissive: '#38bdf8',
      emissiveIntensity: 0.45,
    });
    const darkFacetMat = makePBR('siliconDarkMat', scene, {
      albedo: '#64748b',
      metallic: 0.65,
      roughness: 0.22,
      emissive: '#1e3a5f',
      emissiveIntensity: 0.35,
    });
    const sparkleMat = makePBR('siliconSparkleMat', scene, {
      albedo: '#ffffff',
      metallic: 0.1,
      roughness: 0.1,
      emissive: '#7dd3fc',
      emissiveIntensity: 2.6,
    });

    const shards: Array<{
      pos: [number, number, number];
      scale: [number, number, number];
      rot: [number, number, number];
      dark?: boolean;
    }> = [
      { pos: [0, 0.25, 0], scale: [1.1, 1.55, 0.95], rot: [0.18, 0.3, -0.14] },
      { pos: [-0.72, -0.1, 0.28], scale: [0.75, 1.15, 0.72], rot: [0.25, 0.9, 0.42], dark: true },
      { pos: [0.78, -0.18, -0.18], scale: [0.72, 1.05, 0.72], rot: [-0.28, -0.5, -0.45] },
      { pos: [0.22, -0.35, 0.68], scale: [0.68, 0.92, 0.66], rot: [0.48, 0.15, -0.18], dark: true },
      { pos: [-0.3, -0.32, -0.62], scale: [0.64, 0.88, 0.65], rot: [-0.45, 0.6, 0.22] },
    ];

    shards.forEach((s, idx) => {
      const crystal = MeshBuilder.CreatePolyhedron(
        `silicon_shard_${idx}`,
        { type: 1, size: 0.75 },
        scene
      );
      crystal.position.set(...s.pos);
      crystal.scaling.set(...s.scale);
      crystal.rotation.set(...s.rot);
      crystal.material = s.dark ? darkFacetMat : crystalMat;
      crystal.parent = root;
    });

    // Subtle floating specular motes matching iron.jpg polish
    const motes: Array<[number, number, number, number]> = [
      [0.65, 1.25, 0.35, 0.085],
      [-1.05, 0.78, 0.2, 0.065],
      [1.12, 0.2, 0.45, 0.06],
      [-0.6, -0.95, 0.55, 0.065],
      [0.85, -0.85, -0.3, 0.055],
    ];
    motes.forEach(([x, y, z, d], idx) => {
      const mote = MeshBuilder.CreateSphere(`silicon_mote_${idx}`, { diameter: d }, scene);
      mote.position.set(x, y, z);
      mote.material = sparkleMat;
      mote.parent = root;
    });

    return root;
  }

  // Offline-only parts. Material swatches use sRGB like the item art, while
  // Babylon performs its PBR calculations in linear space.
  const finish = (id: string, hex: string, metal: number, roughness: number, emission = 0) => {
    const m = new PBRMaterial(id, scene);
    m.albedoColor = Color3.FromHexString(hex).toLinearSpace();
    m.metallic = metal;
    m.roughness = roughness;
    if (emission) m.emissiveColor = m.albedoColor.scale(emission);
    else if (roughness > 0.21) detailSurface(m, 'alloy');
    return m;
  };
  const steel = finish('Brushed aluminium', '#cbdae3', 0.72, 0.27);
  if (propId === 'maintenance_kit') {
    // Use the same case, lid and handle as Terr-H. Reserve individual latch
    // pins, stamped corner guards and moulded side ribs for the close-up.
    buildIndustrial(root, 'studio_kit', 'maintenance_kit');
    const p = new MachineParts(root);
    const gasket = finish('Seal', '#162434', 0.14, 0.62);
    const bumper = finish('Corner', '#63717b', 0.42, 0.45);
    for (const s of [-1, 1]) {
      const x = s * 0.162;
      p.box(gasket, [x, 0.17, 0.164], [0.031, 0.021, 0.007]);
      p.drum(steel, [x, 0.175, 0.169], 0.009, 0.049, 0.009, 12, [0, 0, Math.PI / 2]);
      for (const y of [0.129, 0.208])
        p.drum(gasket, [x, y, 0.163], 0.008, 0.004, 0.008, 8, [Math.PI / 2, 0, 0]);
      p.casing(bumper, [0.205 * s, 0.021, 0], [0.076, 0.042, 0.245], 0.012);
      p.box(gasket, [0.247 * s, 0.088, 0], [0.011, 0.086, 0.164]);
      for (let i = -2; i <= 2; i++)
        p.box(bumper, [0.254 * s, 0.088, 0.031 * i], [0.013, 0.075, 0.014]);
      p.box(steel, [s * 0.076, 0.266, 0], [0.041, 0.012, 0.051]);
      p.casing(gasket, [0, 0.173, 0.149 * s], [0.406, 0.009, 0.009], 0.002);
      for (let j = -2; j <= 2; j++)
        p.box(bumper, [0.131 * s, 0.263, j * 0.037], [0.033, 0.007, 0.018]);
    }
    p.casing(gasket, [0, 0.324, 0], [0.144, 0.035, 0.041], 0.008);
    p.finish('clamps');
    return root;
  }
  if (propId === 'concrete') {
    const p = new MachineParts(root);
    const aggregate = makePBR('Cast regolith', scene, {
      albedo: '#d2c7af',
      metallic: 0.01,
      roughness: 0.88,
    });
    aggregate.albedoColor = aggregate.albedoColor.toLinearSpace();
    detailSurface(aggregate, 'stone');
    const strapping = finish('Binding', '#f99e24', 0.26, 0.44);
    const dark = finish('Sleeve', '#24313c', 0.18, 0.61);
    // Cast units separated by timber battens. Recesses expose reinforcement sleeves.
    for (let i = 0; i < 3; i++) {
      const y = 0.151 + 0.29 * i;
      p.box(aggregate, [0, y, 0], [1.8, 0.244, 1.06]);
      for (const side of [-1, 1]) {
        if (i < 2) p.box(dark, [side * 0.638, y + 0.143, 0], [0.078, 0.048, 0.93]);
        for (let k = -3; k <= 3; k++)
          p.drum(dark, [k * 0.236, y, side * 0.529], 0.086, 0.009, 0.086, 12, [Math.PI / 2, 0, 0]);
      }
    }
    for (const x of [-0.587, 0.587]) {
      for (const y of [0.022, 0.862]) p.box(strapping, [x, y, 0], [0.081, 0.022, 1.108]);
      for (const s of [-1, 1]) p.box(strapping, [x, 0.438, s * 0.544], [0.081, 0.845, 0.023]);
      p.casing(dark, [x, 0.446, 0.563], [0.124, 0.169, 0.022], 0.019);
      p.casing(steel, [x, 0.448, 0.577], [0.092, 0.118, 0.021], 0.011);
      p.box(dark, [x, 0.445, 0.591], [0.062, 0.026, 0.012]);
    }
    p.finish('stack');
    // Aggregate flecks in the matrix and scattered dark air pockets. The
    // metric UVs on the exposed ends keep the specks round at each scale.
    const tile = new Uint8Array(128 * 128 * 4);
    let seed = 0x23ec;
    for (let i = 0; i < tile.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const grit = seed >>> 24;
      const value = grit < 12 ? 76 + grit * 3 : grit > 241 ? 253 : 137 + Math.round(grit / 3);
      tile.set([value, value, value, 255], i);
    }
    const stone = RawTexture.CreateRGBATexture(tile, 128, 128, scene, true);
    stone.wrapU = stone.wrapV = Texture.WRAP_ADDRESSMODE;
    stone.uScale = stone.vScale = 3;
    stone.gammaSpace = false;
    aggregate.albedoTexture = stone;
    return root;
  }
  const mount = (mesh: Mesh, mat: PBRMaterial, x: number, y: number, z: number) => {
    mesh.parent = root;
    mesh.material = mat;
    mesh.position.set(x, y, z);
    return mesh;
  };
  const box = (
    mat: PBRMaterial,
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number
  ) => mount(MeshBuilder.CreateBox(mat.name, { width, height, depth }, scene), mat, x, y, z);
  const drum = (
    mat: PBRMaterial,
    diameter: number,
    height: number,
    y: number,
    x = 0,
    z = 0,
    tessellation = 64
  ) =>
    mount(
      MeshBuilder.CreateCylinder(mat.name, { height, diameter, tessellation }, scene),
      mat,
      x,
      y,
      z
    );
  const ring = (mat: PBRMaterial, diameter: number, thickness: number, y: number) =>
    mount(
      MeshBuilder.CreateTorus(mat.name, { diameter, thickness, tessellation: 64 }, scene),
      mat,
      0,
      y,
      0
    );
  if (propId === 'silicon_wafer') {
    const silicon = finish('Polished silicon', '#ffffff', 0.39, 0.17);
    silicon.albedoTexture = waferPattern(scene);
    silicon.clearCoat.isEnabled = true;
    silicon.clearCoat.roughness = 0.18;
    drum(steel, 2.56, 0.061, 0, 0, 0, 128);
    drum(silicon, 2.515, 0.012, 0.035, 0, 0, 128);
    ring(steel, 2.54, 0.022, 0.027);
    root.rotation.set(0.25, -0.28, -0.23);
    return root;
  }
  const body = finish('Graphite enamel', '#435569', 0.42, 0.34);
  const rubber = finish('Recess', '#0e1924', 0.08, 0.52);
  const copper = finish('Copper', '#ff9148', 0.68, 0.28);
  const fasteners = (radius: number, y: number, count: number) => {
    for (let index = 0; index < count; index++) {
      const angle = (index * Math.PI * 2) / count;
      const x = Math.cos(angle) * radius,
        z = Math.sin(angle) * radius;
      drum(steel, 0.097, 0.025, y, x, z, 12);
      drum(rubber, 0.047, 0.004, y + 0.013, x, z, 6);
    }
  };
  if (propId === 'wire') {
    // A continuous helix with a swept free end and a crimp connector.
    drum(rubber, 1.52, 1.36, 0);
    for (const side of [-1, 1]) {
      drum(body, 2.12, 0.135, side * 0.727);
      ring(steel, 2.085, 0.065, side * 0.775);
      ring(rubber, 2.06, 0.065, side * 0.67);
    }
    drum(rubber, 1.79, 0.02, 0.796);
    drum(body, 1.69, 0.025, 0.81);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const x = Math.cos(a) * 0.596,
        z = Math.sin(a) * 0.596;
      drum(rubber, 0.35, 0.016, 0.824, x, z);
      drum(copper, 0.255, 0.01, 0.832, x, z);
      drum(rubber, 0.225, 0.01, 0.838, x, z);
    }
    drum(steel, 0.81, 0.09, 0.85);
    drum(rubber, 0.55, 0.012, 0.898);
    ring(copper, 0.57, 0.022, 0.904);
    fasteners(0.353, 0.893, 6);
    const path = Array.from({ length: 721 }, (_, i) => {
      const t = i / 720;
      const a = Math.PI * 2 * 15 * t + Math.PI / 2;
      return new Vector3(0.794 * Math.cos(a), 0.62 - 1.23 * t, 0.794 * Math.sin(a));
    });
    const tail = Curve3.CreateCatmullRomSpline(
      [
        path[path.length - 1],
        new Vector3(-0.5, -0.61, 0.855),
        new Vector3(-1.02, -0.53, 0.92),
        new Vector3(-1.31, -0.25, 0.9),
        new Vector3(-1.35, 0.04, 0.86),
      ],
      10
    ).getPoints();
    mount(
      MeshBuilder.CreateTube(
        'Winding',
        { path: path.concat(tail.slice(1)), radius: 0.041, tessellation: 12 },
        scene
      ),
      copper,
      0,
      0,
      0
    );
    drum(rubber, 0.16, 0.23, 0.11, -1.35, 0.86);
    drum(steel, 0.185, 0.11, 0.24, -1.35, 0.86);
    drum(copper, 0.09, 0.18, 0.376, -1.35, 0.86);
    root.rotation.set(0.22, 0.1, -0.26);
  }
  if (propId === 'solar_cell') {
    const cells = ['#143881', '#2352a4', '#133776'].map((color, i) =>
      finish('Photodiode ' + i, color, 0.24, 0.19)
    );
    const trace = finish('Silver conductor', '#a1c3eb', 0.48, 0.25);
    box(body, 2.4, 0.135, 1.77, 0, -0.08, 0);
    box(rubber, 2.39, 0.035, 1.76, 0, 0, 0);
    for (const side of [-1, 1]) {
      box(steel, 2.44, 0.13, 0.053, 0, -0.014, side * 0.881);
      box(steel, 0.053, 0.13, 1.72, side * 1.19, -0.014, 0);
      box(copper, 0.33, 0.054, 0.21, 1.37, -0.04, side * 0.47);
      box(rubber, 0.112, 0.108, 0.25, 1.244, -0.04, side * 0.47);
    }
    for (let col = 0; col < 4; col++) {
      const x = (col - 1.5) * 0.566;
      for (let row = 0; row < 3; row++) {
        const z = (row - 1) * 0.552;
        box(cells[(row + col * 2) % 3], 0.55, 0.026, 0.535, x, 0.028, z);
      }
      for (let i = -5; i <= 5; i++) {
        box(trace, 0.004, 0.003, 1.633, x + i * 0.049, 0.043, 0);
      }
    }
    for (let row = -1; row <= 1; row++) {
      for (const side of [-1, 1]) {
        box(steel, 2.28, 0.012, 0.017, 0, 0.05, row * 0.552 + side * 0.135);
      }
    }
    for (const x of [-1.14, 1.14]) {
      for (const z of [-0.813, 0.813]) {
        box(steel, 0.131, 0.044, 0.137, x, 0.066, z);
        drum(rubber, 0.074, 0.01, 0.093, x, z, 8);
        drum(steel, 0.039, 0.013, 0.1, x, z, 6);
      }
    }
    root.rotation.set(0.56, 0.84, -0.2);
  }
  if (propId === 'rotor_blade') {
    const ceramic = finish('Ceramic composite', '#e6eef2', 0.17, 0.35);
    const orange = finish('Warning enamel', '#ff7625', 0.15, 0.31);
    // Successive closed sections twist from a circular shank to a cambered foil.
    const section = (t: number) => {
      const blend = Math.min(1, t * 5);
      const chord = 0.42 + blend * (0.54 - 0.87 * t);
      const twist = 0.59 - 0.42 * t;
      return Array.from({ length: 32 }, (_, i) => {
        const angle = (i * Math.PI) / 16;
        const u = Math.cos(angle);
        const z = u * chord * 0.5;
        const y =
          Math.sin(angle) * (0.21 * (1 - blend) + 0.118 * chord * blend * (1 - 0.66 * u)) +
          0.072 * chord * (1 - u * u) * blend;
        return new Vector3(
          -1.23 + 3.1 * t,
          y * Math.cos(twist) - z * Math.sin(twist) + t * t * 0.13,
          z * Math.cos(twist) + y * Math.sin(twist) + 0.18 * t * t
        );
      });
    };
    const span = (from: number, to: number, mat: PBRMaterial) => {
      const paths = Array.from({ length: 17 }, (_, i) => section(from + ((to - from) * i) / 16));
      if (to === 1) paths.push(paths[16].map(() => new Vector3(1.88, 0.13, 0.18)));
      mount(
        MeshBuilder.CreateRibbon(
          'Airfoil',
          { pathArray: paths, closePath: true, sideOrientation: Mesh.DOUBLESIDE },
          scene
        ),
        mat,
        0,
        0,
        0
      );
    };
    span(0, 0.114, body);
    span(0.114, 0.135, orange);
    span(0.135, 0.785, ceramic);
    span(0.785, 0.815, orange);
    span(0.815, 0.846, ceramic);
    span(0.846, 1, orange);
    const shaft = (m: PBRMaterial, d: number, length: number, x: number) => {
      const hub = drum(m, d, length, 0, x);
      hub.rotation.z = Math.PI / 2;
    };
    shaft(body, 0.46, 0.5, -1.455);
    shaft(steel, 0.51, 0.09, -1.24);
    shaft(steel, 0.6, 0.087, -1.694);
    shaft(rubber, 0.37, 0.018, -1.741);
    shaft(copper, 0.5, 0.045, -1.346);
    shaft(rubber, 0.485, 0.034, -1.606);
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * i) / 5;
      box(steel, 0.168, 0.021, 0.056, -1.479, 0.229 * Math.cos(a), 0.229 * Math.sin(a)).rotation.x =
        a;
    }
    root.rotation.set(0.31, 0.23, 0.62);
  }
  if (propId === 'power_core') {
    const cyan = finish('Indicator', '#46e8ff', 0.06, 0.2, 1.1);
    drum(rubber, 0.89, 1.74, 0);
    for (let i = -4; i <= 4; i++) {
      ring(cyan, 0.948, 0.103, i * 0.155);
      ring(steel, 1.015, 0.027, i * 0.155 + 0.076);
    }
    for (const sign of [-1, 1]) {
      drum(steel, 1.486, 0.09, sign * 0.744);
      drum(body, 1.46, 0.33, sign * 0.948, 0, 0, 12);
      drum(rubber, 1.4, 0.079, sign * 1.148);
      drum(steel, 1.29, 0.085, sign * 1.195);
      ring(copper, 1.432, 0.05, sign * 0.84);
      ring(steel, 1.395, 0.047, sign * 1.084);
      for (let n = 0; n < 12; n++) {
        const a = ((n + 0.5) * Math.PI) / 6;
        box(
          rubber,
          0.025,
          0.117,
          0.219,
          0.704 * Math.cos(a),
          sign * 0.967,
          0.704 * Math.sin(a)
        ).rotation.y = -a;
      }
    }
    drum(body, 0.91, 0.054, 1.245);
    drum(rubber, 0.695, 0.031, 1.28);
    ring(cyan, 0.594, 0.034, 1.302);
    drum(copper, 0.371, 0.082, 1.313, 0, 0, 8);
    fasteners(0.54, 1.24, 8);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const x = Math.cos(a),
        z = Math.sin(a);
      box(body, 0.158, 1.466, 0.2, x * 0.611, 0, z * 0.611).rotation.y = -a;
      box(steel, 0.033, 1.346, 0.088, x * 0.697, 0, z * 0.697).rotation.y = -a;
      for (const side of [-1, 1]) {
        box(copper, 0.2, 0.154, 0.235, x * 0.611, side * 0.587, z * 0.611).rotation.y = -a;
      }
    }
    root.rotation.set(0.21, 0.13, -0.245);
  }
  return root;
}

// A lithographic die grid with metallic pads and a thin-film colour sweep.
// The texture only exists while the offline studio is open.
function waferPattern(scene: Scene) {
  const texture = new DynamicTexture('Die mask', 1024, scene, true);
  const ctx = texture.getContext();
  ctx.fillStyle = '#dece97';
  ctx.fillRect(0, 0, 1024, 1024);
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 16; col++) {
      const x = 64 * col,
        y = 64 * row;
      const phase = (col + 1.2 * row) * 0.32;
      const hue = 212 + 58 * Math.sin(phase);
      ctx.fillStyle = 'hsl(' + hue + ',65%,' + (42 + 13 * Math.cos(phase * 2)) + '%)';
      ctx.fillRect(x + 1, y + 1, 62, 62);
      ctx.fillStyle = 'rgba(4,14,66,0.55)';
      ctx.fillRect(x + 7, y + 7, 33, 36);
      ctx.fillRect(x + 43, y + 7, 13, 48);
      ctx.fillStyle = 'rgba(220,240,255,0.56)';
      for (let lane = 0; lane < 5; lane++) ctx.fillRect(x + 10 + lane * 6, y + 10, 2, 29);
      ctx.fillStyle = '#ecc885';
      for (let pad = 0; pad < 4; pad++) ctx.fillRect(x + 7 + pad * 9, y + 49, 6, 5);
    }
  }
  texture.update();
  return texture;
}
