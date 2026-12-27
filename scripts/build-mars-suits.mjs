import { writeFileSync } from 'node:fs';
import { T, RoundedBoxGeometry, mergeGeometries, mergeVertices, dir, rig } from './game-rig.mjs';
const V = T.Vector3,
  pi = Math.PI;
async function suit(survey) {
  const { out, skeleton, ids, finish } = rig();
  const batches = new Map();
  function mat(name, color, metalness = 0.15, roughness = 0.55, emissive = 0) {
    const m = new T.MeshStandardMaterial({ name, color, metalness, roughness, emissive });
    batches.set(m, []);
    return m;
  }
  const shell = mat('Ceramic weave', survey ? 0xf2e6cf : 0xcadcd9);
  const fabric = mat('Pressure layer', survey ? 0x9e9486 : 0x536b74, 0.03, 0.94);
  const dark = mat('Seal', 0x172533, 0.1, 0.79);
  const steel = mat('Brushed titanium', 0x728391, 0.62, 0.31);
  const mark = mat('Division stripe', survey ? 0xe95b23 : 0x008f9b, 0.24, 0.41);
  const lens = mat('Solar filter', survey ? 0xc26414 : 0x0b597b, 0.68, 0.14);
  const foil = mat('Visor lip', survey ? 0xf3ae48 : 0x71e2e7, 0.68, 0.2);
  const led = mat('Status lights', 0x98faff, 0.12, 0.28, 0x5aecff);
  function part(b, m, g, x, y, z, rot = [0, 0, 0]) {
    if (!ids.has(b)) throw Error('missing joint ' + b);
    g.applyMatrix4(new T.Matrix4().makeRotationFromEuler(new T.Euler(...rot)));
    g.translate(x, y, z);
    const n = g.attributes.position.count,
      indices = new Uint16Array(n * 4),
      weights = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      indices[4 * i] = ids.get(b);
      weights[4 * i] = 1;
    }
    g.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices, 4));
    g.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
    g.deleteAttribute('uv');
    g.clearGroups();
    const indexed = g.index ? g : mergeVertices(g, 0.00001);
    // Very thin rounded plates can collapse an edge after vertex welding.
    const faces = [],
      tri = indexed.index.array;
    for (let i = 0; i < tri.length; i += 3) {
      const a = tri[i],
        b = tri[i + 1],
        c = tri[i + 2];
      if (a !== b && b !== c && c !== a) faces.push(a, b, c);
    }
    indexed.setIndex(faces);
    batches.get(m).push(indexed);
  }
  function box(b, m, x, y, z, w, h, d, r = 0.008, rot) {
    part(b, m, new RoundedBoxGeometry(w, h, d, 1, r), x, y, z, rot);
  }
  function oval(b, m, x, y, z, w, h, d, rot) {
    part(
      b,
      m,
      new T.SphereGeometry(1, b === head ? 48 : 24, b === head ? 32 : 16).scale(w, h, d),
      x,
      y,
      z,
      rot
    );
  }
  function drum(b, m, x, y, z, r, h, rot, t = r) {
    part(b, m, new T.CylinderGeometry(t, r, h, 24), x, y, z, rot);
  }
  function tube(b, m, r, pts) {
    part(
      b,
      m,
      new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((p) => new V(...p))), 24, r, 8),
      0,
      0,
      0
    );
  }
  const chest = 'spine_05',
    waist = 'spine_01',
    hip = 'pelvis',
    head = 'head';
  const lateral = [0, 0, pi / 2],
    front = [pi / 2, 0, 0];
  // Floating segmented pressure shell and load-bearing waist belt.
  oval(hip, fabric, 0, 0.906, -0.01, 0.189, 0.137, 0.134);
  oval(waist, dark, 0, 1.035, -0.01, 0.149, 0.158, 0.116);
  oval('spine_03', fabric, 0, 1.144, -0.015, 0.164, 0.149, 0.126);
  for (let j = 0; j < 6; j++)
    part(
      j < 3 ? waist : 'spine_03',
      j === 0 ? steel : dark,
      new T.TorusGeometry(0.139, 0.013, 8, 32).rotateX(pi / 2).scale(1, 1, 0.81),
      0,
      0.987 + j * 0.026,
      -0.012
    );
  box(hip, dark, 0, 0.966, -0.005, 0.38, 0.075, 0.27, 0.035);
  box(hip, steel, 0, 0.968, 0.133, 0.115, 0.063, 0.023);
  box(hip, mark, 0, 0.968, 0.148, 0.063, 0.037, 0.012);
  oval(chest, shell, 0, 1.257, -0.012, 0.212, 0.181, 0.155);
  box(chest, mark, 0, 1.281, 0.102, 0.336, 0.151, 0.07, 0.033);
  box(chest, dark, 0, 1.266, 0.139, 0.222, 0.135, 0.05, 0.019);
  box(chest, steel, 0, 1.271, 0.165, 0.195, 0.106, 0.017);
  box(chest, dark, -0.027, 1.278, 0.177, 0.118, 0.058, 0.011);
  for (let i = 0; i < 4; i++)
    box(chest, led, -0.065 + i * 0.024, 1.28, 0.185, 0.015, 0.021 + i * 0.004, 0.006, 0.002);
  for (let j = 0; j < 2; j++)
    drum(chest, j ? mark : foil, 0.062, 1.25 + j * 0.041, 0.181, 0.014, 0.014, front);
  for (const [m, y, r, h] of [
    [dark, 1.398, 0.164, 0.06],
    [steel, 1.423, 0.175, 0.023],
    [mark, 1.439, 0.169, 0.013],
    [dark, 1.46, 0.149, 0.035],
  ])
    drum(chest, m, 0, y, -0.022, r, h);
  // Layered helmet, convex gold or blue solar shield and seal.
  oval(head, shell, 0, 1.614, -0.021, 0.191, 0.198, 0.187);
  for (const [m, z, w, h, d] of [
    [dark, 0.055, 0.189, 0.155, 0.152],
    [foil, 0.076, 0.18, 0.142, 0.143],
    [lens, 0.103, 0.166, 0.128, 0.133],
  ])
    oval(head, m, 0, 1.61, z, w, h, d);
  box(head, mark, 0, 1.79, -0.023, 0.062, 0.04, 0.131, 0.018);
  box(head, dark, 0, 1.615, -0.199, 0.165, 0.074, 0.032, 0.014);
  for (let j = -2; j <= 2; j++)
    box(head, j === 0 ? led : steel, j * 0.027, 1.615, -0.217, 0.013, 0.035, 0.006, 0.002);
  for (const j of [-1, 1]) {
    box(head, dark, j * 0.083, 1.744, 0.11, 0.063, 0.027, 0.034, 0.007);
    for (const i of [-1, 0, 1])
      box(head, steel, j * 0.083 + i * 0.014, 1.745, 0.129, 0.006, 0.017, 0.008, 0.001);
  }
  // Modular life support. Survey has an aerial and hard cases, habitat crew carries twin cylinders.
  const pack = survey ? 0.304 : 0.252;
  box(chest, dark, 0, 1.202, -0.189, pack + 0.045, 0.458, 0.133, 0.036);
  box(chest, shell, 0, 1.215, -0.258, pack, 0.42, 0.134, 0.027);
  box(chest, mark, 0, 1.337, -0.325, pack - 0.019, 0.106, 0.021);
  box(chest, dark, 0, 1.192, -0.327, pack - 0.06, 0.142, 0.022);
  for (let j = 0; j < 6; j++)
    box(chest, steel, 0, 1.142 + j * 0.02, -0.343, pack - 0.095, 0.009, 0.016, 0.003);
  box(chest, steel, 0, 1.059, -0.32, pack - 0.03, 0.071, 0.03);
  for (let j = -1; j <= 1; j++)
    box(chest, j === 1 ? mark : led, 0.062 * j, 1.062, -0.337, 0.042, 0.013, 0.007, 0.003);
  // Raised stencil denotes unit A or habitat H.
  for (const side of [-1, 1]) {
    box(chest, shell, 0.021 * side, 1.338, -0.34, 0.014, 0.071, 0.008, 0.002, [
      0,
      0,
      survey ? side * 0.36 : 0,
    ]);
  }
  box(chest, shell, 0, 1.332, -0.34, 0.043, 0.012, 0.008, 0.001);
  if (survey) {
    drum(chest, dark, -0.137, 1.463, -0.235, 0.016, 0.147);
    drum(chest, steel, -0.137, 1.622, -0.235, 0.006, 0.21);
    drum(chest, mark, -0.137, 1.73, -0.235, 0.009, 0.031);
  }
  for (const s of [-1, 1]) {
    const side = s === 1 ? 'l' : 'r';
    const joint = (k) => k + '_' + side;
    const arm = joint('upperarm'),
      fore = joint('lowerarm'),
      hand = joint('hand'),
      thigh = joint('thigh'),
      calf = joint('calf'),
      foot = joint('foot');
    drum(head, dark, s * 0.178, 1.607, -0.018, 0.082, 0.047, lateral);
    drum(head, mark, s * 0.202, 1.607, -0.018, 0.064, 0.015, lateral);
    drum(head, steel, s * 0.213, 1.607, -0.018, 0.039, 0.014, lateral);
    box(head, dark, s * 0.147, 1.718, 0.085, 0.052, 0.043, 0.063);
    box(head, led, s * 0.147, 1.718, 0.119, 0.037, 0.022, 0.008, 0.003);
    if (survey) box(chest, mark, s * 0.166, 1.242, -0.242, 0.055, 0.283, 0.106, 0.018);
    else {
      drum(chest, mark, s * 0.164, 1.198, -0.229, 0.05, 0.325);
      for (const j of [-1, 1]) {
        oval(chest, steel, s * 0.164, 1.198 + j * 0.16, -0.229, 0.05, 0.047, 0.05);
        drum(chest, dark, s * 0.164, 1.198 + j * 0.108, -0.229, 0.054, 0.029);
      }
    }
    // Umbilicals loop around the ribcage into the front ports.
    tube(chest, dark, 0.018, [
      [s * 0.124, 1.105, -0.26],
      [s * 0.19, 1.103, -0.141],
      [s * 0.193, 1.077, -0.02],
      [s * 0.154, 1.075, 0.118],
      [s * 0.116, 1.152, 0.127],
    ]);
    drum(chest, steel, s * 0.116, 1.154, 0.124, 0.031, 0.035, front);
    drum(chest, mark, s * 0.116, 1.154, 0.147, 0.019, 0.013, front);
    box(hip, fabric, s * 0.173, 0.921, 0.015, 0.093, 0.134, 0.145, 0.015);
    box(hip, dark, s * 0.173, 0.944, 0.089, 0.076, 0.027, 0.009);
    // Sleeve shells, rotating cuffs, vacuum gloves and articulated fingers.
    oval(arm, dark, s * 0.194, 1.336, -0.024, 0.114, 0.107, 0.109);
    oval(arm, shell, s * 0.247, 1.336, -0.024, 0.13, 0.102, 0.1);
    drum(arm, mark, s * 0.27, 1.335, -0.024, 0.104, 0.041, lateral);
    oval(fore, dark, s * 0.391, 1.333, -0.024, 0.104, 0.073, 0.076);
    for (let j = 0; j < 5; j++)
      drum(
        fore,
        j % 2 ? fabric : dark,
        s * (0.381 + 0.017 * j),
        1.334,
        -0.023,
        0.079,
        0.012,
        lateral
      );
    drum(fore, shell, s * 0.517, 1.336, -0.019, 0.081, 0.147, lateral, 0.069);
    for (let j = 0; j < 3; j++)
      drum(
        fore,
        [steel, mark, dark][j],
        s * (0.582 + j * 0.022),
        1.336,
        -0.016,
        0.076,
        0.023,
        lateral
      );
    if (s === 1) {
      box(fore, dark, 0.508, 1.408, -0.017, 0.091, 0.038, 0.089);
      box(fore, led, 0.508, 1.428, -0.017, 0.067, 0.006, 0.055);
    }
    oval(hand, dark, s * 0.675, 1.334, -0.016, 0.086, 0.052, 0.067);
    box(hand, shell, s * 0.675, 1.37, -0.015, 0.083, 0.029, 0.086, 0.013);
    for (let j = 0; j < 4; j++)
      oval(
        joint(['index', 'middle', 'ring', 'pinky'][j] + '_01'),
        dark,
        s * 0.759,
        1.322,
        0.027 - j * 0.029,
        0.055 - Math.abs(j - 1) * 0.006,
        0.02,
        0.016
      );
    oval(hand, dark, s * 0.699, 1.311, 0.043, 0.054, 0.024, 0.026, [0, -s * 0.59, 0]);
    // Contoured leg shells, cargo pouch, gaiters, tread and toe armor.
    const x = s * 0.103;
    oval(thigh, fabric, x, 0.688, -0.006, 0.102, 0.244, 0.121);
    drum(thigh, dark, x, 0.645, -0.004, 0.114, 0.044);
    box(thigh, s === 1 ? shell : mark, s * 0.189, 0.684, 0, 0.061, 0.154, 0.157, 0.016);
    box(thigh, dark, x, 0.653, 0.109, 0.114, 0.059, 0.022);
    box(thigh, steel, x, 0.653, 0.122, 0.075, 0.038, 0.012);
    box(thigh, mark, x, 0.653, 0.13, 0.042, 0.019, 0.008);
    for (const delta of [-1, 1]) {
      drum(calf, steel, x + delta * 0.046, 0.511, 0.121, 0.007, 0.009, front);
      box(calf, steel, x + delta * 0.043, 0.311, 0.1, 0.008, 0.128, 0.007, 0.002);
    }
    box(calf, mark, x, 0.274, 0.102, 0.073, 0.015, 0.006, 0.002);
    box(thigh, steel, s * 0.222, 0.708, 0, 0.009, 0.025, 0.12);
    oval(calf, dark, x, 0.478, 0.002, 0.093, 0.115, 0.107);
    box(calf, shell, x, 0.478, 0.084, 0.143, 0.144, 0.07, 0.032);
    box(calf, mark, x, 0.472, 0.121, 0.096, 0.021, 0.008, 0.003);
    drum(calf, fabric, x, 0.311, 0.005, 0.086, 0.226, undefined, 0.098);
    box(calf, shell, x, 0.311, 0.081, 0.134, 0.184, 0.038, 0.017);
    for (let j = 0; j < 4; j++)
      drum(calf, [dark, steel, mark, dark][j], x, 0.139 + j * 0.026, 0.008, 0.093, 0.027);
    box(foot, dark, x, 0.092, 0.049, 0.177, 0.147, 0.281, 0.046);
    box(foot, shell, x, 0.088, 0.135, 0.18, 0.099, 0.153, 0.029);
    box(foot, dark, x, 0.03, 0.06, 0.189, 0.049, 0.312, 0.012);
    for (let j = 0; j < 7; j++)
      box(foot, steel, x, 0.009, -0.067 + j * 0.043, 0.175, 0.018, 0.019, 0.003);
  }
  const suitGeometry = mergeGeometries(
    [...batches.values()].map((parts) => mergeGeometries(parts)),
    true
  );
  const mesh = new T.SkinnedMesh(suitGeometry, [...batches.keys()]);
  mesh.name = survey ? 'Ares Survey' : 'Haven Crew';
  mesh.bind(skeleton, new T.Matrix4());
  out.add(mesh);
  const data = await finish();
  const file = survey ? 'Ares-Survey.glb' : 'Haven-Crew.glb';
  writeFileSync(new URL(file, dir), Buffer.from(data));
  console.log(file, data.byteLength);
}
await suit(true);
await suit(false);
