import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { MachineParts } from '../building/MachineParts';
import { detailSurface } from '../scene/SurfaceMaterials';
import {
  BUS_NOZZLES,
  PIONEER_MOUNT,
  SATURN,
  SATURN_NOZZLES,
  type NozzleBank,
} from './LaunchDimensions';
import { enginePlumes, thrustRing, type StarshipModel } from './StarshipModel';

export interface SaturnVModel {
  root: TransformNode;
  stages: TransformNode[];
  /** Stack station 100 is the physical mating face, not the shuttle origin. */
  shipMount: TransformNode;
  cruiseBus: TransformNode;
  /** S-IC/S-II skirt, originally zeroed in the S-II frame. */
  interstage: TransformNode;
  releaseInterstage(): TransformNode;
  /** Negative X first, then positive X. */
  fairing: readonly [TransformNode, TransformNode];
  attachShip(ship: StarshipModel): void;
  /** 0 = locked, 1 = open. Call before releasing the halves to free flight. */
  setFairingOpen(progress: number): void;
  /** Released nodes retain their world poses. The shot controller owns subsequent motion. */
  releaseFairing(): readonly [TransformNode, TransformNode];
  releaseStage(index: 0 | 1): TransformNode;
  /** The cruise bus follows Pioneer until releaseCruiseBus(). */
  releaseShip(): TransformNode;
  releaseCruiseBus(): TransformNode;
  setThrust(amount: number, stageIndex?: number, seconds?: number, centreOn?: boolean): void;
  setCruiseThrust(amount: number, seconds?: number): void;
  dispose(): void;
}

/** Stay in quaternions through a near-vertical attitude and arbitrary parent roll. */
function release(node: TransformNode) {
  node.rotationQuaternion ??= Quaternion.FromEulerVector(node.rotation);
  node.setParent(null);
  node.computeWorldMatrix(true);
  return node;
}

/** Three-stage Saturn V derivative. See LaunchDimensions for the shared stack datums. */
export function createSaturnV(scene: Scene): SaturnVModel {
  const root = new TransformNode('saturn-v', scene);
  const materials: PBRMaterial[] = [];
  function material(name: string, color: string, metal = 0, roughness = 0.7) {
    const m = new PBRMaterial('saturn-' + name, scene);
    m.albedoColor = Color3.FromHexString(color).toLinearSpace();
    m.metallic = metal;
    m.roughness = roughness;
    if (name !== 'stencil' && !name.startsWith('exhaust')) detailSurface(m, 'alloy');
    materials.push(m);
    return m;
  }
  const white = material('ivory', '#e8e7dc');
  const black = material('roll-pattern', '#182027');
  const steel = material('engine-alloy', '#7a858c', 0.82, 0.4);
  const rib = material('corrugations', '#c4c8c3', 0.45);
  const copper = material('engine-feed', '#ac7755', 0.7);
  const foil = material('insulation', '#daa558', 0.52, 0.48);
  const cells = material('solar-cells', '#193557', 0.28, 0.23);
  const stages = SATURN.stageY.map((y, index) => {
    const stage = new TransformNode(['saturn-S-IC', 'saturn-S-II', 'saturn-S-IVB'][index], scene);
    stage.parent = root;
    stage.position.y = y;
    return stage;
  });
  function engines(p: MachineParts, bank: NozzleBank) {
    const { diameter, height, y } = bank;
    for (const [x, z] of bank.centres) {
      p.drum(
        steel,
        [x, y + height / 2, z],
        diameter,
        height,
        diameter * 0.41,
        32,
        [0, 0, 0],
        Mesh.NO_CAP
      );
      p.drum(black, [x, y + 0.025, z], diameter * 0.94, 0.035, diameter * 0.94, 28);
      p.drum(copper, [x, y + height, z], diameter * 0.46, height * 0.17, diameter * 0.46, 20);
      for (let n = 0; n < 5; n++) {
        const d = diameter * (0.92 - n * 0.08);
        p.drum(
          steel,
          [x, y + height * (0.16 + n * 0.14), z],
          d,
          Math.min(0.055, height * 0.06),
          d,
          28,
          [0, 0, 0],
          Mesh.NO_CAP
        );
      }
      p.link(
        copper,
        [x + diameter * 0.26, y + height * 0.7, z],
        [x + diameter * 0.26, y + height * 1.4, z],
        diameter * 0.07
      );
    }
  }
  const plumes = stages.map((stage, i) => {
    const bank = SATURN_NOZZLES[i];
    const motor = (group: NozzleBank) =>
      enginePlumes(
        stage,
        group,
        material('exhaust-' + i, '#ffffff'),
        i === 0 ? 'kerosene' : 'hydrogen'
      );
    const centre = motor({ ...bank, centres: [bank.centres[0]] });
    const outer =
      bank.centres.length > 1 ? motor({ ...bank, centres: bank.centres.slice(1) }) : null;
    return (amount: number, seconds = 0, centreOn = true) => {
      centre(centreOn ? amount : 0, seconds);
      outer?.(amount, seconds);
    };
  });
  function barrel(p: MachineParts, bottom: number, height: number, diameter: number) {
    p.drum(white, [0, bottom + height / 2, 0], diameter, height, diameter, 64);
    for (const y of [bottom + 0.15, bottom + height - 0.15])
      p.drum(rib, [0, y, 0], diameter + 0.07, 0.2, diameter + 0.07, 64);
  }
  // Wrap the registration marks around the barrel. Merge in local coordinates before parenting.
  function stripes(stage: TransformNode, centre: number, height: number, diameter: number) {
    const marks = Array.from({ length: 4 }, (_, i) => {
      const mark = MeshBuilder.CreateCylinder(
        'roll-stripe',
        {
          diameter: diameter + 0.04,
          height,
          tessellation: 12,
          arc: 0.125,
          cap: Mesh.NO_CAP,
        },
        scene
      );
      mark.position.y = centre;
      mark.rotation.y = (i * Math.PI) / 2 - Math.PI / 8;
      return mark;
    });
    const band = Mesh.MergeMeshes(marks, true);
    if (band) {
      band.name = stage.name + '-roll-pattern';
      band.parent = stage;
      band.material = black;
    }
  }
  const [, secondBase, thirdBase] = SATURN.stageY;
  const { barrelDiameter: wide, upperDiameter: narrow, taperTopY, deckY, couplingY, busY } = SATURN;
  const first = new MachineParts(stages[0]);
  barrel(first, 4.2, 37.9, wide);
  first.drum(black, [0, 6.1, 0], 10.2, 3.6, 10.2, 64);
  first.drum(white, [0, 3.2, 0], 9.65, 2.3, 10.1, 64);
  stripes(stages[0], 37.7, 8.2, wide);
  const skirt = secondBase - 42.1;
  first.drum(rib, [0, 42.1 + skirt / 2, 0], wide, skirt, wide, 64);
  first.drum(steel, [0, secondBase - 0.12, 0], 10.21, 0.24, 10.21, 64);
  for (const y of [10.3, 21.7, 30.3, 41.6]) first.drum(black, [0, y, 0], 10.18, 0.13, 10.18, 64);
  for (let i = 0; i < 40; i++) {
    const a = (i * Math.PI) / 20;
    first.link(
      rib,
      [Math.sin(a) * 5.06, 4.4, Math.cos(a) * 5.06],
      [Math.sin(a) * 5.06, 7.8, Math.cos(a) * 5.06],
      0.065
    );
  }
  engines(first, SATURN_NOZZLES[0]);
  // Instrument/feed conduits and four stabilising skirt fins.
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    first.box(rib, [Math.sin(a) * 5.12, 22.5, Math.cos(a) * 5.12], [0.25, 29.5, 0.24], [0, a, 0]);
    first.box(
      white,
      [Math.sin(a) * 5.55, 3.5, Math.cos(a) * 5.55],
      [1.9, 4.4, 0.25],
      [0, a + Math.PI / 2, 0]
    );
    first.box(
      black,
      [Math.sin(a) * 6.05, 1.7, Math.cos(a) * 6.05],
      [1.25, 0.5, 0.28],
      [0, a + Math.PI / 2, 0]
    );
  }
  first.finish('first-stage');
  const second = new MachineParts(stages[1]);
  barrel(second, 2.8, 23.3, wide);
  const interstage = new TransformNode('saturn-S-IC-interstage', scene);
  interstage.parent = stages[1];
  const skirtParts = new MachineParts(interstage);
  skirtParts.drum(black, [0, 1.4, 0], wide, 2.8, wide, 64, [0, 0, 0], Mesh.NO_CAP);
  stripes(stages[1], 4.8, 3.8, wide);
  second.drum(black, [0, 25.5, 0], 10.18, 0.35, 10.18, 64);
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16;
    skirtParts.link(
      rib,
      [Math.sin(a) * 5.07, 0.1, Math.cos(a) * 5.07],
      [Math.sin(a) * 5.07, 2.8, Math.cos(a) * 5.07],
      0.075
    );
  }
  skirtParts.finish('skirt');
  engines(second, SATURN_NOZZLES[1]);
  for (const [x, z] of SATURN_NOZZLES[1].centres)
    second.drum(steel, [x, 2.65, z], 0.87, 0.34, 1.44, 24);
  const taperHeight = taperTopY - secondBase - 26.1;
  second.drum(
    white,
    [0, 26.1 + taperHeight / 2, 0],
    wide,
    taperHeight,
    narrow,
    64,
    [0, 0, 0],
    Mesh.NO_CAP
  );
  second.drum(
    steel,
    [0, taperTopY - secondBase - 0.09, 0],
    narrow + 0.19,
    0.18,
    narrow + 0.1,
    64,
    [0, 0, 0],
    Mesh.NO_CAP
  );
  second.finish('second-stage');
  const third = new MachineParts(stages[2]);
  barrel(third, taperTopY - thirdBase, 16.6, narrow);
  stripes(stages[2], 7.2, 3.6, narrow);
  third.drum(black, [0, 21.7, 0], 6.69, 0.5, 6.69, 64);
  third.drum(steel, [0, 5, 0], 1.58, 0.8, 3.6, 32);
  engines(third, SATURN_NOZZLES[2]);
  const deck = deckY - thirdBase;
  barrel(third, 22, deck - 22, narrow);
  third.drum(black, [0, deck - 0.26, 0], 6.7, 0.28, 6.7, 64);
  const adapter = busY - deckY;
  third.drum(steel, [0, deck + adapter / 2, 0], 3.1, adapter, 2.7, 48, [0, 0, 0], Mesh.NO_CAP);
  third.drum(rib, [0, deck + adapter - 0.05, 0], 2.78, 0.1, 2.78, 48, [0, 0, 0], Mesh.NO_CAP);
  third.finish('third-stage');
  const shipMount = new TransformNode('saturn-shuttle-mount', scene);
  shipMount.parent = stages[2];
  shipMount.position.y = couplingY - thirdBase;

  // Insulated annular cruise stage. Its central well surrounds the three
  // shuttle bells, and its four correction motors sit outside the adapter.
  const cruiseBus = new TransformNode('pioneer-cruise-bus', scene);
  cruiseBus.parent = shipMount;
  const busHeight = couplingY - busY;
  cruiseBus.position.y = -busHeight;
  const ringHeight = 0.16;
  const well = PIONEER_MOUNT.aperture;
  const busShape = [
    [well, 0],
    [1.39, 0],
    [1.54, 0.25],
    [2.06, 0.42],
    [2.06, 1.58],
    [1.78, 1.78],
    [1.18, busHeight - ringHeight],
    [well, busHeight - ringHeight],
    [well, 0],
  ].map(([r, y]) => new Vector3(r, y, 0));
  const blanket = MeshBuilder.CreateLathe(
    'pioneer-cruise-insulation',
    {
      shape: busShape,
      sideOrientation: Mesh.DOUBLESIDE,
      tessellation: 48,
    },
    scene
  );
  blanket.material = foil;
  blanket.parent = cruiseBus;
  thrustRing(cruiseBus, steel, busHeight - ringHeight, ringHeight);
  const bus = new MachineParts(cruiseBus);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6,
      x = Math.sin(a),
      z = Math.cos(a);
    const solar = i % 3 !== 0;
    bus.box(steel, [x * 2.05, 1, z * 2.05], [1.02, 1.11, 0.09], [0, a, 0]);
    bus.box(solar ? cells : white, [x * 2.1, 1, z * 2.1], [0.95, 1.03, 0.034], [0, a, 0]);
    for (const y of [0.75, 1, 1.25])
      bus.box(rib, [x * 2.12, y, z * 2.12], [0.96, solar ? 0.015 : 0.05, 0.02], [0, a, 0]);
    bus.link(rib, [x * 1.12, 1.98, z * 1.12], [x * 1.96, 1.62, z * 1.96], 0.065);
  }
  engines(bus, BUS_NOZZLES);
  bus.finish('power-and-thermal');
  const setCruiseThrust = enginePlumes(
    cruiseBus,
    BUS_NOZZLES,
    material('exhaust-cruise', '#ffffff'),
    'methane'
  );

  function shell(side: -1 | 1) {
    const half = new TransformNode('saturn-fairing-' + side, scene);
    half.parent = stages[2];
    half.position.y = deck;
    function skin(name: string, shape: Vector3[], paint: PBRMaterial) {
      const surface = MeshBuilder.CreateLathe(
        name,
        {
          shape,
          arc: 0.5,
          closed: false,
          tessellation: 36,
          sideOrientation: Mesh.DOUBLESIDE,
        },
        scene
      );
      surface.parent = half;
      surface.rotation.y = (side * Math.PI) / 2;
      surface.material = paint;
    }
    const outer = SATURN.fairing.map(([y, r]) => new Vector3(r, y - deckY, 0));
    const inner = outer.map(
      ({ x, y }) => new Vector3(Math.max(0, x - SATURN.wall), x === 0 ? y - SATURN.wall : y, 0)
    );
    skin('saturn-fairing-outer', outer, white);
    skin('saturn-fairing-liner', inner, rib);
    skin('saturn-fairing-rim', [outer[0], inner[0]], steel);
    const fastening = new MachineParts(half);
    for (const z of [-1, 1]) {
      for (let i = 1; i < outer.length; i++) {
        const a = outer[i - 1],
          b = outer[i];
        fastening.link(
          steel,
          [0.04 * side, a.y, z * (a.x - 0.04)],
          [0.04 * side, b.y, z * (b.x - 0.04)],
          0.08,
          0.11
        );
      }
      for (const y of [0.25, 2.6, 4.8, 6.7])
        fastening.box(copper, [side * 0.1, y, z * 3.29], [0.19, 0.17, 0.08]);
    }
    fastening.finish('separation-joint');
    return half;
  }
  const fairing = [shell(-1), shell(1)] as const;

  if (typeof document !== 'undefined') {
    const tex = new DynamicTexture('saturn-stencil', { width: 256, height: 1024 }, scene, false);
    tex.hasAlpha = true;
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 256, 1024);
    ctx.textAlign = 'center';
    ctx.font = 'bold 142px sans-serif';
    ctx.fillStyle = '#16212a';
    for (const [i, letter] of [...'USA'].entries()) ctx.fillText(letter, 128, 260 + i * 252);
    tex.update();
    const ink = material('stencil', '#ffffff');
    ink.albedoTexture = tex;
    ink.useAlphaFromAlbedoTexture = true;
    ink.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    const pathArray = [-5.25, 5.25].map((y) =>
      Array.from({ length: 13 }, (_, i) => {
        const r = wide / 2 + 0.015;
        const a = ((i / 12 - 0.5) * 2.3) / r;
        return new Vector3(r * Math.sin(a), y, -r * Math.cos(a));
      })
    );
    for (const yaw of [0, Math.PI]) {
      const label = MeshBuilder.CreateRibbon(
        'saturn-USA',
        {
          pathArray,
          sideOrientation: Mesh.DOUBLESIDE,
        },
        scene
      );
      label.parent = stages[0];
      label.position.y = 25;
      label.rotation.y = yaw;
      label.material = ink;
    }
  }
  for (const mesh of root.getChildMeshes()) mesh.isPickable = false;
  let payload: TransformNode | null = null;
  return {
    root,
    stages,
    shipMount,
    fairing,
    cruiseBus,
    interstage,
    releaseInterstage: () => release(interstage),
    attachShip(ship) {
      payload = ship.root;
      payload.parent = shipMount;
      payload.position.set(0, -PIONEER_MOUNT.socketY, 0);
      payload.rotationQuaternion = null;
      payload.rotation.setAll(0);
      payload.scaling.setAll(1);
      ship.setThrust(0);
      ship.setLanding(0);
      ship.setHatch(0);
      ship.setWingFold(1);
      cruiseBus.parent = payload;
      cruiseBus.rotationQuaternion = null;
      cruiseBus.rotation.setAll(0);
      cruiseBus.position.set(0, PIONEER_MOUNT.socketY - busHeight, 0);
    },
    setFairingOpen(progress) {
      const t = Math.min(1, Math.max(0, progress));
      // Eject radially first so rotation cannot sweep the rim through the deck.
      for (const [i, half] of fairing.entries()) {
        if (!half.parent) continue;
        const side = i === 0 ? -1 : 1;
        half.position.set(side * 5.6 * t, deck + 0.3 * t, 0);
        half.rotation.z = -side * Math.max(0, t - 0.2) * 0.8;
      }
    },
    releaseFairing() {
      for (const half of fairing) release(half);
      return fairing;
    },
    releaseStage(index) {
      plumes[index](0);
      return release(stages[index]);
    },
    releaseShip() {
      if (!payload) throw new Error('Attach Pioneer before releasing the payload');
      return release(payload);
    },
    releaseCruiseBus() {
      setCruiseThrust(0);
      return release(cruiseBus);
    },
    setThrust(amount, stageIndex = 0, seconds = 0, centreOn = true) {
      plumes.forEach((thrust, i) => thrust(i === stageIndex ? amount : 0, seconds, centreOn));
    },
    setCruiseThrust,
    dispose() {
      if (payload?.parent === shipMount) release(payload);
      for (const owned of [...fairing, cruiseBus, interstage, ...stages])
        if (!owned.isDisposed()) owned.dispose(false);
      root.dispose(false);
      for (const m of materials) m.dispose(true, true);
    },
  };
}
