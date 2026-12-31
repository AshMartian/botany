import { detailSurface } from '@/models/scene/SurfaceMaterials';
import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  TransformNode,
  VertexBuffer,
  VertexData,
  Vector3,
} from '@babylonjs/core';
import { rooms, defaultLayout } from '@/services/CrewRoute';
import { hydroSlots, type PlanterSpan } from '../biology/HomePlanters';

// Build each bay in its own tangent frame, then batch its static surfaces by finish.
export function furnishHabitat(root: TransformNode) {
  const scene = root.getScene();
  const batches = new Map<PBRMaterial, Mesh[]>();
  const stocks = new Map<PBRMaterial, PlanterSpan[]>();
  function finish(name: string, hex: string, glow = 0, metal = 0.22) {
    const m = new PBRMaterial(root.name + ' ' + name, scene);
    m.albedoColor = Color3.FromHexString(hex);
    m.metallic = metal;
    m.roughness =
      name === 'quilt' ? 0.91 : name === 'carbon' ? 0.74 : name === 'titanium' ? 0.34 : 0.48;
    m.emissiveColor = m.albedoColor.scale(glow);
    if (glow < 0.5) {
      const leaves = name === 'new growth' || name === 'leaves';
      if (leaves) {
        m.backFaceCulling = false;
        m.twoSidedLighting = true;
      }
      detailSurface(m, leaves ? 'leaf' : name === 'quilt' ? 'cloth' : 'fitting');
    }
    batches.set(m, []);
    return m;
  }
  const ceramic = finish('porcelain', '#cac8bd', 0, 0.04),
    carbon = finish('carbon', '#0d131c', 0, 0.08),
    alloy = finish('titanium', '#596675', 0, 0.72),
    linen = finish('quilt', '#244461', 0.012, 0),
    iris = finish('iris', '#af80ff', 0.68),
    strip = finish('hydro lamp', '#dbbcff', 1.5),
    ice = finish('telemetry', '#62e5fb', 0.65),
    lime = finish('new growth', '#81cf77', 0.11, 0),
    jade = finish('leaves', '#217969', 0.06, 0),
    amber = finish('reading light', '#ffb473', 0.68);
  strip.metadata = { growLamp: true };
  let angle = 0;
  function place(part: Mesh, m: PBRMaterial, x: number, y: number, z: number) {
    part.position.set(
      x * Math.cos(angle) + z * Math.sin(angle),
      y + 0.36,
      z * Math.cos(angle) - x * Math.sin(angle)
    );
    part.rotation.y = angle;
    part.material = m;
    batches.get(m)?.push(part);
    return part;
  }
  // Accumulate hard-edged fittings and folded leaves directly. No temporary
  // scene node or world matrix per drawer pull, louver, keycap or blade.
  const inserts = new Map<PBRMaterial, { p: number[]; i: number[]; uv: number[] }>();
  function insert(m: PBRMaterial) {
    let geometry = inserts.get(m);
    if (!geometry) {
      geometry = { p: [], i: [], uv: [] };
      inserts.set(m, geometry);
    }
    return geometry;
  }
  const cube = VertexData.CreateBox({ size: 1 });
  function plate(m: PBRMaterial, x: number, y: number, z: number, w: number, h: number, d: number) {
    const { p, i, uv } = insert(m);
    const offset = p.length / 3;
    const points = cube.positions,
      indices = cube.indices,
      tex = cube.uvs;
    if (!points || !indices || !tex) throw Error('Missing fitting geometry');
    const c = Math.cos(angle),
      s = Math.sin(angle);
    for (let j = 0; j < points.length; j += 3) {
      const u = x + w * points[j],
        v = z + d * points[j + 2];
      p.push(c * u + s * v, y + 0.36 + h * points[j + 1], c * v - s * u);
    }
    for (const j of indices) i.push(offset + j);
    uv.push(...tex);
  }
  function line(m: PBRMaterial, r: number, points: [number, number, number][]) {
    const path = points.map((p) => new Vector3(...p));
    place(
      MeshBuilder.CreateTube('conduit', { path, radius: r, tessellation: 7 }, scene),
      m,
      0,
      0,
      0
    );
  }
  // Project a subdivided unit cube onto an inset core with elliptical edges.
  // Each piece has one continuous skin, including the lip and end caps.
  function shell(
    m: PBRMaterial,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    corner: number,
    lip: number
  ) {
    const mesh = MeshBuilder.CreateBox('shell', { size: 2 }, scene);
    mesh.increaseVertices(3);
    const pos = mesh.getVerticesData(VertexBuffer.PositionKind);
    const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
    if (!pos || !normals) throw Error('Missing shell geometry');
    const radii = [corner, lip, corner];
    const core = [w / 2 - corner, h / 2 - lip, d / 2 - corner];
    for (let i = 0; i < pos.length; i += 3) {
      const ax = Math.hypot(pos[i], pos[i + 1], pos[i + 2]);
      for (let k = 0; k < 3; k++) {
        const v = pos[i + k];
        const sign = Math.abs(v) < 0.001 ? 0 : Math.sign(v);
        pos[i + k] = sign * core[k] + (v * radii[k]) / ax;
        normals[i + k] = v / radii[k];
      }
      const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
      for (let k = 0; k < 3; k++) normals[i + k] /= length;
    }
    mesh.setVerticesData(VertexBuffer.PositionKind, pos);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.refreshBoundingInfo();
    return place(mesh, m, x, y, z);
  }
  function box(m: PBRMaterial, x: number, y: number, z: number, w: number, h: number, d: number) {
    if (Math.min(w, h, d) >= 0.055) {
      const radius = Math.min(w * 0.3, d * 0.3, h * 0.38, 0.052);
      return shell(m, x, y, z, w, h, d, radius, radius);
    }
    plate(m, x, y, z, w, h, d);
  }
  function disc(m: PBRMaterial, x: number, y: number, z: number, r: number, h: number) {
    return place(
      MeshBuilder.CreateCylinder(
        'hub',
        { diameter: r * 2, height: h, tessellation: r < 0.2 ? 14 : 32 },
        scene
      ),
      m,
      x,
      y,
      z
    );
  }
  function ring(m: PBRMaterial, z: number, y: number, r: number, thickness: number) {
    // Keep the full circular silhouette but use six facets around the 14–38 mm tube.
    const shape = Array.from({ length: 7 }, (_, i) => {
      const a = (i * Math.PI) / 3;
      return new Vector3(r + thickness * 0.5 * Math.cos(a), thickness * 0.5 * Math.sin(a), 0);
    });
    place(
      MeshBuilder.CreateLathe(
        'halo',
        { shape, tessellation: r < 1.5 ? 44 : 64, closed: false },
        scene
      ),
      m,
      0,
      y,
      z
    );
  }
  // Rounded end caps on the counters keep the aisle free of sharp corners.
  function slab(m: PBRMaterial, y: number, z: number, w: number, h: number, d: number) {
    shell(m, 0, y, z, w, h, d, d * 0.41, Math.min(0.038, h * 0.43));
  }
  function lounge() {
    plate(alloy, 0, 0.063, 2.03, 1.48, 0.094, 0.54);
    slab(carbon, 0.21, 2.053, 1.94, 0.36, 0.714);
    // Recessed seat storage with retaining lips and two flush latches.
    for (const sign of [-1, 1]) {
      const x = sign * 0.342;
      plate(alloy, x, 0.185, 1.685, 0.65, 0.184, 0.054);
      plate(carbon, x, 0.218, 1.653, 0.168, 0.055, 0.012);
      plate(ceramic, x, 0.232, 1.645, 0.127, 0.014, 0.009);
    }
    slab(iris, 0.32, 2.03, 1.96, 0.025, 0.78);
    for (const side of [-1, 1]) {
      shell(linen, side * 0.393, 0.42, 2.03, 0.777, 0.14, 0.745, 0.105, 0.065);
      shell(alloy, side * 0.393, 0.361, 2.03, 0.78, 0.032, 0.746, 0.11, 0.014);
    }
    for (const side of [-1, 1]) {
      box(ceramic, side * 0.86, 0.59, 2.02, 0.13, 0.32, 0.58);
      box(amber, side * 0.86, 0.76, 2.02, 0.085, 0.012, 0.38);
    }
    for (let i = -2; i <= 2; i++)
      shell(linen, i * 0.313, 0.74, 2.285, 0.302, 0.54, 0.15, 0.045, 0.045).rotation.x = 0.17;
    for (const x of [-0.86, 0.86]) {
      disc(alloy, x, 0.778, 2, 0.072, 0.012);
      disc(ceramic, x, 0.852, 2, 0.052, 0.136);
      disc(carbon, x, 0.921, 2, 0.047, 0.004);
      disc(amber, x, 0.85, 2, 0.053, 0.01);
      const loop = place(
        MeshBuilder.CreateTorus(
          'handle',
          { diameter: 0.069, thickness: 0.012, tessellation: 16 },
          scene
        ),
        ceramic,
        x + Math.sign(x) * 0.05,
        0.852,
        2
      );
      loop.rotation.x = Math.PI / 2;
    }
  }
  function quarters() {
    plate(carbon, 0, 0.065, 2, 1.77, 0.096, 0.59);
    slab(alloy, 0.24, 2.022, 2.09, 0.39, 0.75);
    slab(amber, 0.39, 2, 2.12, 0.018, 0.83);
    slab(ceramic, 0.48, 2, 2.1, 0.12, 0.81);
    // Leave the seated contact plane at 0.61 m. Narrow compressed channels
    // separate the padded baffles, with a turned-down sheet at the pillow.
    shell(linen, 0.21, 0.557, 2, 1.39, 0.055, 0.78, 0.05, 0.024);
    for (let i = 0; i < 8; i++) {
      const x = -0.383 + i * 0.17;
      shell(linen, x, 0.586, 2, 0.168, 0.048, 0.776, 0.052, 0.023);
    }
    shell(ceramic, -0.422, 0.603, 2, 0.145, 0.041, 0.784, 0.047, 0.02);
    shell(ceramic, -0.718, 0.647, 2, 0.357, 0.16, 0.635, 0.14, 0.079).rotation.z = -0.13;
    // A padded wall, headboard reading light and overhead cargo bins.
    plate(carbon, 0, 1.175, 2.379, 1.89, 1.465, 0.047);
    for (let i = 0; i < 5; i++) {
      const x = (i - 2) * 0.364;
      plate(linen, x, 1.1, 2.345, 0.354, 0.922, 0.036);
      plate(alloy, x, 1.735, 2.244, 0.355, 0.31, 0.231);
      plate(ceramic, x, 1.732, 2.124, 0.344, 0.284, 0.023);
      plate(carbon, x, 1.661, 2.109, 0.136, 0.047, 0.011);
      plate(alloy, x, 1.674, 2.101, 0.104, 0.013, 0.01);
    }
    for (const end of [-1, 1]) {
      plate(alloy, end * 0.909, 1.455, 2, 0.061, 0.132, 0.44);
      plate(amber, end * 0.877, 1.455, 2, 0.008, 0.059, 0.37);
      plate(carbon, end * 0.877, 1.452, 1.814, 0.013, 0.102, 0.019);
    }
    for (const end of [-1, 1]) {
      box(carbon, end * 0.97, 1.19, 2, 0.085, 1.54, 0.71);
      box(iris, end * 0.97, 1.31, 1.635, 0.036, 0.16, 0.017);
    }
    slab(carbon, 1.96, 2, 2.15, 0.11, 0.85);
    box(amber, 0, 1.896, 1.66, 1.64, 0.015, 0.032);
    // Four personal sleep cassettes slide into a single staggered rest bay.
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.43;
      plate(carbon, x, 0.238, 1.631, 0.418, 0.246, 0.064);
      plate(alloy, x, 0.238, 1.598, 0.399, 0.222, 0.012);
      plate(carbon, x, 0.285, 1.587, 0.173, 0.048, 0.013);
      plate(ceramic, x, 0.299, 1.579, 0.124, 0.013, 0.009);
      for (let j = 0; j <= i; j++)
        box(
          [ceramic, amber, iris, ceramic][i],
          x + 0.044 * (j - i / 2),
          0.19,
          1.59,
          0.021,
          0.065,
          0.009
        );
    }
  }
  function hydro() {
    slab(carbon, 0.42, 2.267, 1.94, 0.81, 0.486);
    plate(carbon, 0, 0.749, 2.084, 1.48, 0.068, 0.536);
    slab(ceramic, 0.81, 2.15, 2, 0.12, 0.73);
    slab(ice, 0.727, 2.15, 1.96, 0.016, 0.72);
    for (const side of [-1, 1]) box(alloy, side * 0.84, 1.24, 2.17, 0.065, 1.02, 0.13);
    slab(ceramic, 1.72, 2.12, 1.97, 0.085, 0.53);
    box(strip, 0, 1.67, 2.12, 1.58, 0.018, 0.34);
    // Paired supply and drain lines follow the rear rail. Collars attach
    // them to the tray and the underside of the lamp service housing.
    for (const side of [-1, 1]) {
      const x = side * 0.805;
      line(alloy, 0.024, [
        [x, 0.85, 2.36],
        [x, 1.48, 2.36],
        [x, 1.54, 2.3],
        [x, 1.54, 2.17],
      ]);
      for (const y of [0.89, 1.16, 1.41]) {
        disc(carbon, x, y, 2.36, 0.038, 0.039);
        if (y > 1) plate(alloy, x, y, 2.281, 0.053, 0.023, 0.161);
      }
      plate(alloy, side * 0.356, 0.386, 2.018, 0.681, 0.553, 0.024);
      plate(carbon, side * 0.356, 0.38, 2.0, 0.628, 0.483, 0.023);
    }
    for (let k = 0; k < 2; k++) {
      const x = -0.49 + k * 0.259;
      disc(ceramic, x, 0.388, 1.912, 0.089, 0.307);
      for (const y of [0.211, 0.563]) disc(alloy, x, y, 1.912, 0.101, 0.051);
      for (const y of [0.308, 0.477]) disc(carbon, x, y, 1.912, 0.092, 0.027);
      line(ice, 0.012, [
        [x, 0.578, 1.912],
        [x, 0.633, 1.912],
        [x, 0.671, 1.954],
        [x, 0.671, 2.024],
      ]);
    }
    // Guard bars retain two replaceable filter cartridges.
    for (const y of [0.308, 0.477])
      line(alloy, 0.014, [
        [-0.629, y, 2.004],
        [-0.629, y, 1.809],
        [-0.08, y, 1.809],
        [-0.08, y, 2.004],
      ]);
    for (let k = 0; k < 7; k++) plate(alloy, 0.36, 0.21 + 0.039 * k, 1.982, 0.491, 0.017, 0.029);
    plate(ceramic, 0.36, 0.546, 1.982, 0.487, 0.069, 0.021);
    plate(ice, 0.35, 0.546, 1.968, 0.319, 0.017, 0.015);
    for (let j = 0; j < 2; j++)
      for (let i = -2; i <= 2; i++) {
        const x = i * 0.302 + 0.048 * j,
          z = 1.974 + j * 0.301;
        disc(carbon, x, 0.888, z, 0.127, 0.046);
        disc(alloy, x, 0.909, z, 0.119, 0.019);
        disc(carbon, x, 0.92, z, 0.103, 0.01);
        const startJade = insert(jade).i.length,
          startLime = insert(lime).i.length;
        for (let k = 0; k < 8; k++) {
          const a = k * 2.4 + i + j;
          // Folded leaves attach to the grow cup, with an arched midrib.
          // The old ellipsoids cost 100 triangles apiece.
          const length = 0.229 + 0.063 * Math.cos(a + i * 0.8) + j * 0.071;
          const { p, uv, i: idx } = insert(k % 3 ? jade : lime);
          const start = p.length / 3;
          for (let row = 0; row < 4; row++) {
            const t = row / 3;
            const radius = 0.024 + t * (0.031 + k * 0.014);
            const up = length * t * (1 - 0.063 * k) + 0.081 * Math.sin(t * Math.PI);
            const w = [0.004, 0.036, 0.043, 0.001][row];
            for (let side = -1; side <= 1; side++) {
              p.push(
                x + radius * Math.sin(a) + side * w * Math.cos(a),
                0.36 + 0.916 + up - Math.abs(side) * w * 0.42,
                z + radius * Math.cos(a) - side * w * Math.sin(a)
              );
              uv.push(0.5 + side * 0.5, t);
              if (row && side < 1) {
                const n = start + 3 * row + side + 1;
                idx.push(n - 3, n - 2, n, n, n - 2, n + 1);
              }
            }
          }
        }
        if (!j && Math.abs(i) === 1) {
          const slot = hydroSlots[i < 0 ? 0 : 1];
          for (const color of [jade, lime]) {
            const ranges = stocks.get(color) ?? [];
            ranges.push({
              id: slot.id,
              first: color === jade ? startJade : startLime,
              end: insert(color).i.length,
              x,
              y: 1.282,
              z,
              yaw: Math.PI,
              height: 0.676,
              radius: 0.189,
            });
            stocks.set(color, ranges);
          }
        }
      }
  }
  function lab() {
    for (const side of [-1, 1]) box(alloy, side * 0.66, 0.52, 2.18, 0.115, 1.03, 0.53);
    slab(ceramic, 0.94, 2.09, 1.93, 0.092, 0.66);
    slab(ice, 0.88, 2.09, 1.85, 0.017, 0.64);
    // A ventilated power rack and a stack of latched sample trays share
    // the support columns. Keep the central knee well unobstructed.
    for (const side of [-1, 1]) {
      const x = side * 0.672;
      plate(carbon, x, 0.466, 2.075, 0.362, 0.724, 0.462);
      plate(alloy, x, 0.072, 2.074, 0.334, 0.11, 0.401);
      plate(carbon, x, 1.01, 2.281, 0.074, 0.094, 0.069);
      line(alloy, 0.024, [
        [x, 0.822, 2.254],
        [x, 0.828, 2.399],
        [x, 0.91, 2.462],
        [x, 1.17, 2.462],
        [x, 1.225, 2.406],
        [x, 1.225, 2.297],
      ]);
    }
    for (let i = 0; i < 3; i++) {
      const y = 0.236 + i * 0.218;
      plate(ceramic, -0.672, y, 1.837, 0.334, 0.203, 0.039);
      plate(carbon, -0.672, y + 0.035, 1.813, 0.173, 0.049, 0.019);
      plate(alloy, -0.672, y + 0.049, 1.803, 0.127, 0.013, 0.015);
      plate(i === 2 ? amber : ice, -0.79, y - 0.052, 1.816, 0.041, 0.018, 0.011);
    }
    for (let i = 0; i < 2; i++) {
      const y = 0.3 + i * 0.332;
      plate(alloy, 0.672, y, 1.836, 0.334, 0.311, 0.036);
      plate(carbon, 0.672, y, 1.813, 0.288, 0.259, 0.018);
      for (let j = -3; j <= 3; j++) plate(alloy, 0.672, y + j * 0.029, 1.802, 0.245, 0.012, 0.017);
      plate(i ? ice : amber, 0.786, y + 0.113, 1.799, 0.019, 0.012, 0.011);
    }
    box(alloy, 0, 1.38, 2.28, 1.58, 0.781, 0.091);
    box(carbon, 0, 1.38, 2.27, 1.55, 0.75, 0.09);
    for (let i = 0; i < 4; i++) box(alloy, -0.293, 1.18 + i * 0.12, 2.222, 0.809, 0.003, 0.003);
    for (let i = 0; i < 3; i++)
      box(i === 0 ? amber : ice, -0.69 + i * 0.037, 1.681, 2.221, 0.017, 0.016, 0.005);
    for (let i = 0; i < 25; i++) {
      const height = 0.055 + 0.24 * (0.5 + 0.5 * Math.sin(i * 0.69)) + 0.038 * (i % 3);
      box(i % 5 ? ice : iris, -0.68 + i * 0.032, 1.123 + height / 2, 2.218, 0.021, height, 0.009);
    }
    for (let i = 0; i < 7; i++)
      box(
        i === 0 ? amber : ice,
        0.395,
        1.59 - i * 0.068,
        2.218,
        0.36 + 0.12 * Math.sin(i * 7),
        0.014,
        0.008
      );
    box(iris, -0.31, 1.655, 2.218, 0.74, 0.017, 0.009);
    box(carbon, 0, 1, 1.936, 0.86, 0.022, 0.21);
    for (let j = -1; j <= 1; j++)
      for (let i = -5; i <= 5; i++)
        box(
          i === -5 || (j === 1 && i === 5) ? ice : alloy,
          i * 0.072,
          1.014,
          1.94 + 0.052 * j,
          0.06,
          0.009,
          0.041
        );
  }
  disc(carbon, 0, 0.009, 0, 2.72, 0.016);
  for (const r of [0.57, 1.14, 1.57, 2.62]) ring(r === 0.57 ? iris : alloy, 0, 0.021, r, 0.014);
  for (const r of [0.42, 0.84, 1.25]) ring(r === 0.84 ? iris : alloy, 0, 2.63, r, 0.038);
  // The roof intake feeds a low-profile diffuser above the light rings.
  // Its lower face remains over 2.5 m above the walking surface.
  disc(carbon, 0, 3.107, 0, 0.237, 0.98);
  for (const y of [2.72, 3.05, 3.39, 3.581]) disc(alloy, 0, y, 0, 0.254, 0.041);
  disc(alloy, 0, 2.626, 0, 0.412, 0.123);
  disc(carbon, 0, 2.561, 0, 0.358, 0.019);
  for (let i = -6; i <= 6; i++) {
    const z = i * 0.051;
    plate(alloy, 0, 2.55, z, 2 * Math.sqrt(0.361 ** 2 - z * z), 0.022, 0.018);
  }
  disc(carbon, 0, 2.527, 0, 0.084, 0.034);
  disc(ice, 0, 2.506, 0, 0.031, 0.015);
  for (let i = 0; i < 12; i++) {
    angle = ((i + 0.5) * Math.PI) / 6;
    if (i === 0 || i === 11) continue;
    box(carbon, 0, 0.405, 2.66, 1.34, 0.77, 0.084);
    box(alloy, 0, 0.39, 2.61, 1.22, 0.57, 0.033);
    box(iris, 0, 0.79, 2.65, 1.31, 0.016, 0.055);
    // Service panel vents and recessed quarter-turn handles. Shorten the
    // uprights at the curved shoulder to keep them inside the glazing.
    plate(carbon, 0, 0.426, 2.59, 0.924, 0.222, 0.019);
    for (let j = -2; j <= 2; j++) plate(alloy, 0, 0.426 + j * 0.042, 2.576, 0.877, 0.019, 0.016);
    for (const sign of [-1, 1]) {
      box(carbon, sign * 0.64, 1.05, 2.617, 0.065, 0.77, 0.075);
      plate(ice, sign * 0.64, 1.084, 2.574, 0.016, 0.625, 0.012);
      plate(carbon, sign * 0.531, 0.405, 2.589, 0.067, 0.147, 0.021);
      plate(alloy, sign * 0.531, 0.405, 2.575, 0.02, 0.111, 0.018);
    }
  }
  const flush = (bayIndex: number) => {
    for (const [material, { p, i, uv }] of inserts) {
      const mesh = new Mesh('fittings', scene);
      const data = new VertexData();
      const normals: number[] = [];
      VertexData.ComputeNormals(p, i, normals);
      data.positions = p;
      data.normals = normals;
      data.indices = i;
      data.uvs = uv;
      data.applyToMesh(mesh);
      mesh.material = material;
      batches.get(material)?.push(mesh);
    }
    inserts.clear();
    for (const [material, meshes] of batches) {
      if (!meshes.length) continue;
      const group = Mesh.MergeMeshes(meshes, true, true);
      meshes.length = 0;
      if (group) {
        group.name = material.name + ' bay ' + bayIndex;
        group.parent = root;
        group.material = material;
        group.metadata = { furniture: true, bayIndex };
        if (stocks.has(material)) group.metadata.planters = stocks.get(material);
      }
    }
  };
  flush(-1);
  for (const bay of rooms) {
    angle = 0;
    ({ tend: hydro, operate: lab, rest: quarters, gather: lounge })[bay.job]();
    flush(rooms.indexOf(bay));
  }
  arrangeHabitat(root, defaultLayout);
}
export function arrangeHabitat(root: TransformNode, layout: string) {
  // Remember edits made while a distant colony only has a glazed shell.
  if (root.metadata?.habitatLOD) root.metadata.habitatLayout = layout;
  for (const mesh of root.getChildMeshes()) {
    const index = mesh.metadata?.bayIndex;
    if (index >= 0) {
      mesh.rotation.y = (rooms[layout.indexOf(String(index))].angle * Math.PI) / 180;
      mesh.computeWorldMatrix(true);
    }
  }
}
