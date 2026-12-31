import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Scene,
  TransformNode,
} from '@babylonjs/core';
import { MachineParts } from '../building/MachineParts';

export interface SaturnVModel {
  root: TransformNode;
  stages: TransformNode[];
  shipMount: TransformNode;
  setThrust(amount: number, stageIndex?: number): void;
  dispose(): void;
}

/** Three-stage Saturn V derivative, authored in metres; shuttle mount is at y=100. */
export function createSaturnV(scene: Scene): SaturnVModel {
  const root = new TransformNode('saturn-v', scene);
  const materials: PBRMaterial[] = [];
  function material(name: string, color: string, metal = 0, roughness = 0.7) {
    const m = new PBRMaterial('saturn-' + name, scene);
    m.albedoColor = Color3.FromHexString(color);
    m.metallic = metal;
    m.roughness = roughness;
    materials.push(m);
    return m;
  }
  const white = material('ivory', '#e8e7dc');
  const black = material('roll-pattern', '#182027');
  const steel = material('engine-alloy', '#7a858c', 0.82, 0.4);
  const rib = material('corrugations', '#c4c8c3', 0.45);
  const copper = material('engine-feed', '#ac7755', 0.7);
  const flame = material('exhaust', '#ffbc66');
  flame.emissiveColor = new Color3(1, 0.47, 0.1);
  flame.unlit = true;
  flame.alpha = 0.78;
  const core = material('exhaust-core', '#fff3d3');
  core.emissiveColor = new Color3(1, 0.86, 0.54);
  core.unlit = true;
  const stages = [0, 43, 70].map((y, index) => {
    const stage = new TransformNode(['saturn-S-IC', 'saturn-S-II', 'saturn-S-IVB'][index], scene);
    stage.parent = root;
    stage.position.y = y;
    return stage;
  });
  const plumes: Mesh[] = [];
  function engine(
    p: MachineParts,
    parent: TransformNode,
    x: number,
    y: number,
    z: number,
    diameter: number,
    height: number
  ) {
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
    p.drum(black, [x, y + 0.035, z], diameter * 0.9, 0.035, diameter * 0.9, 28);
    p.drum(copper, [x, y + height, z], diameter * 0.46, height * 0.17, diameter * 0.46, 20);
    for (let n = 0; n < 5; n++)
      p.drum(
        steel,
        [x, y + height * (0.16 + n * 0.14), z],
        diameter * (0.92 - n * 0.08),
        0.055,
        diameter * (0.92 - n * 0.08),
        28,
        [0, 0, 0],
        Mesh.NO_CAP
      );
    p.link(
      copper,
      [x + diameter * 0.26, y + height * 0.7, z],
      [x + diameter * 0.26, y + height * 1.4, z],
      diameter * 0.07
    );
    const plume = MeshBuilder.CreateCylinder(
      'saturn-plume',
      {
        height: diameter * 8,
        diameterTop: diameter * 0.86,
        diameterBottom: diameter * 0.08,
        tessellation: 20,
      },
      scene
    );
    plume.parent = parent;
    plume.position.set(x, y - diameter * 4, z);
    plume.material = flame;
    plume.isPickable = false;
    plume.metadata = { y, length: diameter * 8 };
    plume.setEnabled(false);
    plumes.push(plume);
    const inner = MeshBuilder.CreateCylinder(
      'saturn-plume-core',
      {
        height: diameter * 4,
        diameterTop: diameter * 0.56,
        diameterBottom: 0.02,
        tessellation: 16,
      },
      scene
    );
    inner.parent = plume;
    inner.position.y = diameter * 2;
    inner.material = core;
    inner.isPickable = false;
  }
  function barrel(p: MachineParts, bottom: number, height: number, diameter: number) {
    p.drum(white, [0, bottom + height / 2, 0], diameter, height, diameter, 64);
    for (const y of [bottom + 0.15, bottom + height - 0.15])
      p.drum(rib, [0, y, 0], diameter + 0.07, 0.2, diameter + 0.07, 64);
  }
  function stripes(p: MachineParts, centre: number, height: number, radius: number, count = 4) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      p.box(
        black,
        [Math.sin(a) * radius, centre, Math.cos(a) * radius],
        [radius * 0.72, height, 0.055],
        [0, a, 0]
      );
    }
  }
  const first = new MachineParts(stages[0]);
  barrel(first, 4.2, 37.9, 10.1);
  first.drum(black, [0, 6.1, 0], 10.2, 3.6, 10.2, 64);
  first.drum(white, [0, 3.2, 0], 9.65, 2.3, 10.1, 64);
  stripes(first, 37.7, 8.2, 5.03);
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
  for (const [x, z] of [
    [0, 0],
    [-2.55, -2.55],
    [2.55, -2.55],
    [-2.55, 2.55],
    [2.55, 2.55],
  ])
    engine(first, stages[0], x, 0, z, 2.55, 3.2);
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
  barrel(second, 2.8, 23.3, 10.1);
  second.drum(black, [0, 0.9, 0], 10.1, 1.8, 10.1, 64, [0, 0, 0], Mesh.NO_CAP);
  stripes(second, 4.8, 3.8, 5.04);
  second.drum(black, [0, 25.5, 0], 10.18, 0.35, 10.18, 64);
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 16;
    second.link(
      rib,
      [Math.sin(a) * 5.07, 0.1, Math.cos(a) * 5.07],
      [Math.sin(a) * 5.07, 2.8, Math.cos(a) * 5.07],
      0.075
    );
  }
  for (const [x, z] of [
    [0, 0],
    [-2.55, 0],
    [2.55, 0],
    [0, -2.55],
    [0, 2.55],
  ])
    engine(second, stages[1], x, 0.3, z, 1.75, 2.2);
  second.finish('second-stage');
  const third = new MachineParts(stages[2]);
  third.drum(white, [0, 2.7, 0], 10.1, 5.4, 6.6, 64);
  barrel(third, 5.4, 16.6, 6.6);
  stripes(third, 7.2, 3.6, 3.28);
  third.drum(black, [0, 21.7, 0], 6.69, 0.5, 6.69, 64);
  third.drum(white, [0, 24.5, 0], 6.6, 5, 3.4, 48, [0, 0, 0], Mesh.NO_CAP);
  third.drum(rib, [0, 27.2, 0], 3.4, 0.4, 3.4, 40);
  // Open truss payload adaptor leaves the little shuttle's engine bells visible.
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    third.link(
      steel,
      [Math.sin(a) * 1.6, 27.4, Math.cos(a) * 1.6],
      [Math.sin(a) * 1.15, 30, Math.cos(a) * 1.15],
      0.18
    );
  }
  engine(third, stages[2], 0, 1.1, 0, 2.15, 3.5);
  third.finish('third-stage');
  const shipMount = new TransformNode('saturn-shuttle-mount', scene);
  shipMount.parent = stages[2];
  shipMount.position.y = 30;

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
    for (const yaw of [0, Math.PI]) {
      const label = MeshBuilder.CreatePlane(
        'saturn-USA',
        { width: 2.3, height: 10.5, sideOrientation: Mesh.DOUBLESIDE },
        scene
      );
      label.parent = stages[0];
      label.position.set(0, 25, Math.cos(yaw) * 5.085);
      label.rotation.y = yaw + Math.PI;
      label.material = ink;
    }
  }
  for (const mesh of root.getChildMeshes()) mesh.isPickable = false;
  return {
    root,
    stages,
    shipMount,
    setThrust(amount: number, stageIndex = 0) {
      const t = Math.max(0, Math.min(1, amount));
      for (const plume of plumes) {
        plume.setEnabled(t > 0.001 && plume.parent === stages[stageIndex]);
        plume.scaling.y = 0.25 + 0.75 * t;
        plume.position.y = plume.metadata.y - plume.metadata.length * 0.5 * plume.scaling.y;
      }
    },
    dispose() {
      root.dispose(false);
      for (const m of materials) m.dispose(true, true);
    },
  };
}
