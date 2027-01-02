import {
  Color3,
  Constants,
  DynamicTexture,
  MaterialPluginBase,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
  Quaternion,
  VertexData,
} from '@babylonjs/core';
import { MachineParts } from '../building/MachineParts';
import { detailSurface, projectDetailUVs } from '../scene/SurfaceMaterials';
import { PIONEER_MOUNT, PIONEER_NOZZLES, type NozzleBank } from './LaunchDimensions';
import {
  LANDING_FEET,
  LANDING_CONTACT_LIMITS,
  type LandingContactAssessment,
} from './LandingContacts';

export interface StarshipModel {
  root: TransformNode;
  /** Independent of landing tilt. 0 is flight, 1 is stowed under the launch shroud. */
  setWingFold(progress: number): void;
  setLanding(progress: number): void;
  setHatch(progress: number): void;
  setLandingContacts(contacts: LandingContactAssessment | null, progress?: number): void;
  setThrust(amount: number, seconds?: number): void;
  dispose(): void;
}

const clamp = (value: number) => Math.max(0, Math.min(1, value));

/** The opposing flat faces meet on the socket datum. The bore stays open around the bells. */
export function thrustRing(
  parent: TransformNode,
  material: PBRMaterial,
  y: number,
  height: number
) {
  const { radius: r, aperture: bore } = PIONEER_MOUNT;
  const shape = [
    [bore, 0],
    [r - 0.015, 0],
    [r, 0.015],
    [r, height - 0.015],
    [r - 0.015, height],
    [bore, height],
    [bore, 0],
  ].map(([x, h]) => new Vector3(x, h, 0));
  const ring = MeshBuilder.CreateLathe(
    parent.name + '-thrust-ring',
    {
      shape,
      tessellation: 48,
      sideOrientation: Mesh.DOUBLESIDE,
    },
    parent.getScene()
  );
  ring.material = material;
  ring.parent = parent;
  ring.position.y = y;
  ring.isPickable = false;
  return ring;
}

// A ray grazing a jet sees much less luminous gas than one through its centre.
// Evaluate on the interpolated normal so each shell fades before its silhouette.
class ExhaustFalloff extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, 'ExhaustFalloff', 160, {}, true, true);
    this.doNotSerialize = true;
  }

  getClassName() {
    return 'ExhaustFalloff';
  }

  getCustomCode(stage: string) {
    if (stage !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        float jetDepth = smoothstep(0.10, 0.95, abs(dot(normalW, viewDirectionW)));
        finalColor.a *= jetDepth * jetDepth;
      `,
    };
  }
}

/**
 * One transparent draw per active bank. Concentric, fading layers share the
 * actual exit plane, so changing throttle never slides a plume off its bell.
 */
export function enginePlumes(
  parent: TransformNode,
  bank: NozzleBank,
  material: PBRMaterial,
  fuel: 'kerosene' | 'hydrogen' | 'methane'
) {
  const mesh = new Mesh(parent.name + '-exhaust', parent.getScene());
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const warm = fuel === 'kerosene';
  const tint = warm ? [1, 0.32, 0.055] : fuel === 'hydrogen' ? [0.42, 0.58, 1] : [0.17, 0.65, 1];
  const length = bank.diameter * (warm ? 12 : 7);
  const sides = 20;
  for (const [x, z] of bank.centres) {
    for (let layer = 0; layer < 3; layer++) {
      const core = layer === 0;
      const u = layer / 2;
      const base = positions.length / 3;
      // Axial station, expansion, brightness. Vacuum exhaust spreads more rapidly.
      const profile = [
        [0, 1, 1],
        [0.14, warm ? 1.24 : 1.65, 0.85],
        [0.32, warm ? 1.48 : 2.3, 0.48],
        [0.65, warm ? 1.95 : 3.7, 0.15],
        [1, warm ? 2.6 : 5.3, 0],
      ];
      for (const [i, [v, spread, brightness]] of profile.entries()) {
        const radius = bank.diameter * (0.2 + 0.27 * u) * spread;
        for (let j = 0; j < sides; j++) {
          const a = (j * Math.PI * 2) / sides;
          positions.push(
            x + radius * Math.cos(a),
            -v * length * (1 - 0.45 * u),
            z + radius * Math.sin(a)
          );
          const white = core ? 1 - v : 0;
          for (const channel of tint) colors.push(channel + white * (1 - channel));
          colors.push(brightness * (core ? 0.85 : 0.42 * (1.35 - u)));
          if (i > 0) {
            const k = base + i * sides + j,
              next = base + i * sides + ((j + 1) % sides);
            indices.push(k - sides, k, next - sides, k, next, next - sides);
          }
        }
      }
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
  mesh.parent = parent;
  mesh.position.y = bank.y;
  mesh.material = material;
  mesh.isPickable = false;
  mesh.metadata = { exhaust: true };
  material.unlit = true;
  material.alphaMode = Constants.ALPHA_ADD;
  material.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  material.alpha = 0.86;
  if (!parent.getScene().getEngine().isWebGPU) new ExhaustFalloff(material);
  mesh.setEnabled(false);
  return (amount: number, seconds = 0) => {
    const t = clamp(amount);
    mesh.setEnabled(t > 0.001);
    mesh.scaling.y =
      Math.max(0.001, Math.sqrt(t)) *
      (1 + 0.04 * Math.sin(39 * seconds) + 0.02 * Math.sin(71 * seconds));
    material.alpha = 0.86 * Math.min(1, t * 4);
  };
}

/** Original 9 m robot lifting body. +Y is the nose; +Z is the cargo entrance. */
export function createStarship(scene: Scene): StarshipModel {
  const root = new TransformNode('pioneer-shuttle', scene);
  const materials: PBRMaterial[] = [];
  function finish(name: string, color: string, metal = 0, rough = 0.7) {
    const m = new PBRMaterial('pioneer-' + name, scene);
    m.albedoColor = Color3.FromHexString(color).toLinearSpace();
    m.metallic = metal;
    m.roughness = rough;
    if (name !== 'exhaust' && name !== 'stencil' && name !== 'navigation' && name !== 'amber')
      detailSurface(m, 'alloy');
    materials.push(m);
    return m;
  }
  const ivory = finish('ceramic', '#e5dfcc');
  const pale = finish('panel', '#f3eddb');
  const tile = finish('thermal', '#252c32', 0.05, 0.96);
  const seam = finish('seams', '#53595c', 0.35);
  const alloy = finish('alloy', '#89969b', 0.8, 0.35);
  const copper = finish('copper', '#ba7643', 0.65, 0.45);
  const amber = finish('amber', '#f2b560');
  amber.emissiveColor = Color3.FromHexString('#9a4c0c');
  const blue = finish('navigation', '#a8e9f1');
  blue.emissiveColor = Color3.FromHexString('#318da4');
  const interior = finish('interior', '#121d26');

  // Broad, clipped section and an offset blunt nose distinguish the vehicle
  // from a cylindrical launch vehicle. The ventral half carries dark tiles.
  const section = [
    [-0.72, -1],
    [0.72, -1],
    [1, -0.5],
    [1, 0.55],
    [0.63, 1],
    [-0.63, 1],
    [-1, 0.55],
    [-1, -0.5],
  ];
  const rings = [
    [1.5, 1.12, 1.08, 0],
    [2.0, 1.42, 1.3, 0],
    [4.4, 1.48, 1.27, 0],
    [5.8, 1.28, 1.07, -0.08],
    [7.0, 0.91, 0.76, -0.14],
    [8.15, 0.52, 0.48, -0.23],
    [8.75, 0.22, 0.27, -0.3],
    [8.98, 0.025, 0.12, -0.33],
  ];
  const batches = new Map<PBRMaterial, Mesh[]>();
  function panelMesh(
    name: string,
    points: number[],
    indices: number[],
    material: PBRMaterial,
    parent = root
  ) {
    const mesh = new Mesh(name, scene);
    const normals: number[] = [];
    VertexData.ComputeNormals(points, indices, normals);
    const data = new VertexData();
    data.positions = points;
    data.indices = indices;
    data.normals = normals;
    data.uvs = projectDetailUVs(points);
    data.applyToMesh(mesh);
    mesh.material = material;
    mesh.parent = parent;
    mesh.isPickable = false;
    return mesh;
  }
  for (let r = 0; r < rings.length - 1; r++) {
    for (let side = 0; side < 8; side++) {
      // The dorsal robot tube is genuinely open behind its two doors.
      if (r === 1 && side === 4) continue;
      const points: number[] = [];
      for (const [ring, edge] of [
        [r, side],
        [r, (side + 1) % 8],
        [r + 1, (side + 1) % 8],
        [r + 1, side],
      ]) {
        const [y, w, d, z] = rings[ring];
        points.push(section[edge][0] * w, y, section[edge][1] * d + z);
      }
      const m = side < 2 || side === 7 ? tile : r % 3 === 0 ? pale : ivory;
      const mesh = panelMesh('shuttle-hull-panel', points, [0, 1, 2, 0, 2, 3], m);
      const list = batches.get(m) ?? [];
      list.push(mesh);
      batches.set(m, list);
    }
  }
  for (const [m, list] of batches) {
    const mesh = Mesh.MergeMeshes(list, true, true);
    if (mesh) {
      mesh.name = 'pioneer-hull-' + m.name;
      mesh.parent = root;
      mesh.material = m;
      mesh.isPickable = false;
    }
  }
  const p = new MachineParts(root);
  // Flush seams, replaceable thermal blocks and a pair of camera eyes.
  for (let y = 2.3; y <= 5.8; y += 0.42) {
    p.box(seam, [0, y, -1.285 + Math.max(0, y - 4.4) * 0.16], [2.08, 0.018, 0.022]);
    for (const x of [-0.69, 0, 0.69]) p.box(seam, [x, y - 0.2, -1.294], [0.014, 0.4, 0.018]);
  }
  for (const s of [-1, 1]) {
    p.box(alloy, [s * 1.42, 3.1, 0.31], [0.08, 2.1, 0.13]);
    p.box(seam, [s * 0.43, 6.69, 0.75], [0.4, 0.45, 0.08], [-0.2, 0, s * -0.28]);
    p.box(blue, [s * 0.43, 6.69, 0.805], [0.23, 0.22, 0.04], [-0.2, 0, s * -0.28]);
    p.box(tile, [s * 1.47, 3.9, -0.24], [0.025, 0.53, 0.73]);
    for (let i = 0; i < 5; i++)
      p.box(alloy, [s * 1.492, 3.7 + i * 0.095, -0.24], [0.018, 0.026, 0.6]);
    p.box(copper, [s * 1.46, 2.23, 0.3], [0.06, 0.12, 0.4]);
  }
  // A dark robot cradle and tubular structural ribs are visible through the hatch.
  p.box(interior, [0, 3.1, 0.68], [1.77, 2.5, 0.14]);
  p.box(alloy, [0, 1.9, 1.06], [1.65, 0.16, 0.64]);
  for (const x of [-0.83, 0.83]) {
    p.box(alloy, [x, 3.17, 1.29], [0.12, 2.66, 0.13]);
    p.box(amber, [x * 0.91, 2.4, 1.36], [0.055, 0.55, 0.025]);
  }
  p.box(alloy, [0, 4.46, 1.29], [1.74, 0.14, 0.16]);
  p.box(blue, [0, 4.36, 1.38], [0.6, 0.045, 0.025]);
  // Three compact vacuum bells and visible copper feed plumbing.
  const { diameter, y: exit, height: bellHeight } = PIONEER_NOZZLES;
  for (const [x, z] of PIONEER_NOZZLES.centres) {
    p.drum(
      alloy,
      [x, exit + bellHeight / 2, z],
      diameter,
      bellHeight,
      0.3,
      24,
      [0, 0, 0],
      Mesh.NO_CAP
    );
    // Deep shadow in the bells and aft bulkhead stays dark during entry heating.
    p.drum(interior, [x, exit + 0.018, z], 0.62, 0.035, 0.62, 24);
    p.drum(copper, [x, 1.47, z], 0.34, 0.1, 0.34, 16);
    p.link(copper, [x + 0.18, 1.4, z], [x + 0.18, 1.9, z], 0.055);
  }
  p.drum(interior, [0, 1.54, 0], 2.24, 0.08, 2.24, 40);
  thrustRing(root, alloy, PIONEER_MOUNT.socketY, 0.15);
  p.finish('structure');

  const fins: TransformNode[] = [];
  const wingPanels: TransformNode[] = [];
  const { hingeX, wingRootX, wingRootZ, foldRadians } = PIONEER_MOUNT;
  const hinge = hingeX - wingRootX;
  const leadingEdge = (x: number) => 3.6 - (2.98 * x) / 3.3;
  function wingPanel(parent: TransformNode, outline: number[][]) {
    const points = [-0.09, 0.09].flatMap((z) => outline.flatMap(([x, y]) => [x, y, z]));
    const n = outline.length;
    const indices: number[] = [];
    for (let i = 1; i < n - 1; i++) indices.push(0, i + 1, i, n, n + i, n + i + 1);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(i, j, n + j, i, n + j, n + i);
    }
    panelMesh('pioneer-wing-ceramic', points, indices, ivory, parent);
  }
  for (const side of [-1, 1]) {
    const fin = new TransformNode('pioneer-folding-wing-' + side, scene);
    fin.parent = root;
    fin.position.set(side * wingRootX, 1.9, wingRootZ);
    fin.rotation.y = side === 1 ? 0 : Math.PI;
    // Leave a knuckle-width slot so the outer skin clears the inner panel
    // throughout the stroke. Both parts still tilt together for landing.
    const slot = 0.135,
      edge = hinge - slot;
    wingPanel(fin, [
      [0, 0],
      [0, 3.6],
      [edge, leadingEdge(edge)],
      [edge, 0],
    ]);
    const inner = new MachineParts(fin);
    inner.link(tile, [0, 3.6, 0], [edge, leadingEdge(edge), 0], 0.13, 0.21);
    inner.link(tile, [0.1, 0.07, 0], [edge, 0.07, 0], 0.1, 0.22);
    inner.drum(alloy, [0.06, 0.15, 0], 0.35, 0.45, 0.35, 16, [Math.PI / 2, 0, 0]);
    inner.drum(alloy, [hinge, leadingEdge(hinge) / 2, 0], 0.3, leadingEdge(hinge));
    for (const y of [0.18, 1.34, 2.51]) inner.drum(tile, [hinge, y, 0], 0.32, 0.14);
    inner.finish('wing-root');

    const outer = new TransformNode('pioneer-wing-hinge-' + side, scene);
    outer.parent = fin;
    outer.position.x = hinge;
    const lead = leadingEdge(hinge + slot);
    wingPanel(outer, [
      [slot, 0],
      [slot, lead],
      [3.3 - hinge, 0.62],
      [3.5 - hinge, 0],
    ]);
    const details = new MachineParts(outer);
    details.link(tile, [slot, lead, 0], [3.3 - hinge, 0.62, 0], 0.13, 0.21);
    details.link(tile, [slot, 0.07, 0], [3.49 - hinge, 0.07, 0], 0.1, 0.22);
    details.link(alloy, [slot, 0.23, 0.14], [2.75 - hinge, 0.35, 0.14], 0.07);
    details.box(tile, [3.48 - hinge, -0.035, 0], [0.45, 0.12, 0.61]);
    details.box(blue, [3.22 - hinge, 0.45, 0.13], [0.14, 0.12, 0.045]);
    details.finish('wing');
    fins.push(fin);
    wingPanels.push(outer);
  }
  function setWingFold(progress: number) {
    const yaw = foldRadians * clamp(progress);
    wingPanels[0].rotation.y = yaw;
    wingPanels[1].rotation.y = -yaw;
  }
  // The third, dorsal fin unfolds as one stair and the third landing support.
  const stair = new TransformNode('pioneer-dorsal-stair', scene);
  stair.parent = root;
  stair.position.set(0, 1.9, 1.3);
  const steps = new MachineParts(stair);
  steps.box(ivory, [0, 1.95, 0], [1.28, 3.9, 0.12]);
  steps.box(tile, [0, 1.96, 0.085], [1.18, 3.88, 0.05]);
  for (const x of [-0.62, 0.62]) steps.box(alloy, [x, 1.96, -0.04], [0.095, 3.94, 0.15]);
  for (let i = 0; i < 12; i++) {
    steps.box(alloy, [0, 0.19 + i * 0.313, -0.12], [1.12, 0.13, 0.2]);
    for (const x of [-0.5, 0.5])
      steps.box(amber, [x, 0.19 + i * 0.313, -0.23], [0.055, 0.07, 0.018]);
  }
  steps.box(tile, [0, 3.94, 0.02], [1.38, 0.14, 0.55]);
  steps.finish('stair');

  // Three articulated, retractable auger pylons bear the load; aerodynamic
  // wing tips remain elevated so they do not intersect a mild landing slope.
  const pylons = LANDING_FEET.map((foot) => {
    const strut = MeshBuilder.CreateCylinder(
      'pioneer-pylon-' + foot.id,
      { height: 1, diameter: 0.095, tessellation: 12 },
      scene
    );
    strut.parent = root;
    strut.material = alloy;
    const shoe = MeshBuilder.CreateCylinder(
      'pioneer-pylon-shoe-' + foot.id,
      { height: 0.07, diameter: 0.36, tessellation: 12 },
      scene
    );
    shoe.parent = root;
    shoe.material = tile;
    const drill = MeshBuilder.CreateCylinder(
      'pioneer-pylon-auger-' + foot.id,
      { height: 1, diameterTop: 0.09, diameterBottom: 0.035, tessellation: 8 },
      scene
    );
    drill.parent = root;
    drill.material = copper;
    const braceRoot = new TransformNode('pioneer-pylon-brace-' + foot.id, scene);
    braceRoot.parent = root;
    const brace = new MachineParts(braceRoot);
    const from: [number, number, number] =
      foot.id === 'dorsal' ? [0, 1.9, 1.3] : [Math.sign(foot.x) * 3.8, 0.8, -0.32];
    brace.link(alloy, from, [foot.x, foot.attachmentY, foot.z], 0.11);
    brace.drum(copper, [foot.x, foot.attachmentY, foot.z], 0.2, 0.22, 0.2, 12);
    brace.finish('pylon-brace-' + foot.id);
    return { foot, strut, shoe, drill, braceRoot };
  });
  let deployed = 0;
  let currentContacts: LandingContactAssessment | null = null;
  let contactProgress = 1;
  function setLandingContacts(contacts: LandingContactAssessment | null, progress = 1) {
    currentContacts = contacts;
    contactProgress = clamp(progress);
    root.computeWorldMatrix(true);
    const inverse = root.getWorldMatrix().clone().invert();
    for (const pylon of pylons) {
      const leg = contacts?.legs.find((leg) => leg.id === pylon.foot.id);
      const visible = deployed > 0.01 && (!leg || leg.supported);
      for (const mesh of [pylon.strut, pylon.shoe, pylon.drill, pylon.braceRoot])
        mesh.setEnabled(visible);
      const attach = new Vector3(pylon.foot.x, pylon.foot.attachmentY, pylon.foot.z);
      const soil = leg
        ? Vector3.TransformCoordinates(new Vector3(leg.x, leg.y, leg.z), inverse)
        : new Vector3(pylon.foot.x, 0, pylon.foot.z);
      const delta = soil.subtract(attach);
      // Never draw a visual support beyond the same mechanical stroke limit.
      const embed =
        Math.min(LANDING_CONTACT_LIMITS.maxEmbedDepth, leg?.embed ?? 0) *
        clamp(progress) *
        deployed;
      const extension =
        Math.min(LANDING_CONTACT_LIMITS.maxStroke - embed, delta.length()) *
        clamp(progress) *
        deployed;
      const direction = delta.lengthSquared() > 1e-8 ? delta.normalize() : Vector3.Down();
      const end = attach.add(direction.scale(extension));
      pylon.strut.position.copyFrom(attach.add(end).scale(0.5));
      pylon.strut.scaling.y = Math.max(0.001, extension);
      pylon.strut.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
        Vector3.Up(),
        direction,
        new Quaternion()
      );
      pylon.shoe.position.copyFrom(end);
      pylon.shoe.rotationQuaternion = pylon.strut.rotationQuaternion;
      pylon.drill.scaling.y = Math.max(0.001, embed);
      pylon.drill.position.copyFrom(end.add(direction.scale(embed / 2)));
      pylon.drill.rotationQuaternion = pylon.strut.rotationQuaternion;
      pylon.drill.setEnabled(visible && embed > 0.001);
    }
  }

  const doors: TransformNode[] = [];
  for (const side of [-1, 1]) {
    const door = new TransformNode('pioneer-bay-door-' + side, scene);
    door.parent = root;
    door.position.set(side * 0.8, 3.2, 1.32);
    const d = new MachineParts(door);
    d.box(ivory, [-side * 0.395, 0, 0], [0.79, 2.48, 0.13]);
    d.box(seam, [-side * 0.74, 0, 0.075], [0.022, 2.36, 0.025]);
    d.box(copper, [-side * 0.27, -0.15, 0.08], [0.12, 0.29, 0.04]);
    for (const y of [-0.94, 0.94]) d.drum(alloy, [0, y, 0], 0.14, 0.31, 0.14, 12);
    d.finish('door');
    doors.push(door);
  }
  const setThrust = enginePlumes(root, PIONEER_NOZZLES, finish('exhaust', '#ffffff'), 'methane');

  // Procedural mission stencil: no external texture or font dependency.
  if (typeof document !== 'undefined') {
    const texture = new DynamicTexture(
      'pioneer-stencil',
      { width: 512, height: 256 },
      scene,
      false
    );
    texture.hasAlpha = true;
    texture.drawText('PIONEER', null, 106, 'bold 62px sans-serif', '#23343d', 'transparent', true);
    const ctx = texture.getContext() as CanvasRenderingContext2D;
    ctx.font = '29px sans-serif';
    ctx.fillStyle = '#9e5832';
    ctx.textAlign = 'center';
    ctx.fillText('TERRA PROGRAM · 1986', 256, 160);
    texture.update();
    const label = finish('stencil', '#ffffff');
    label.albedoTexture = texture;
    label.useAlphaFromAlbedoTexture = true;
    label.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    const plate = MeshBuilder.CreatePlane(
      'pioneer-mission-marking',
      { width: 1.5, height: 0.75, sideOrientation: Mesh.DOUBLESIDE },
      scene
    );
    plate.parent = root;
    plate.position.set(0, 5.1, 1.147);
    plate.rotation.y = Math.PI;
    plate.rotation.x = -0.14;
    plate.material = label;
    plate.isPickable = false;
  }
  for (const mesh of root.getChildMeshes()) mesh.isPickable = false;
  function setLanding(progress: number) {
    const t = clamp(progress);
    deployed = t;
    for (const fin of fins) fin.rotation.z = -Math.asin(1.2 / 3.5) * t;
    stair.rotation.x = Math.acos(-1.83 / 3.94) * t;
    setLandingContacts(currentContacts, contactProgress);
  }
  function setHatch(progress: number) {
    const t = clamp(progress);
    doors[0].rotation.y = -t * 1.88;
    doors[1].rotation.y = t * 1.88;
  }
  setLanding(0);
  return {
    root,
    setWingFold,
    setLanding,
    setHatch,
    setLandingContacts,
    setThrust,
    dispose() {
      root.dispose(false);
      for (const m of materials) m.dispose(true, true);
    },
  };
}
