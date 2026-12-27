import {
  Color3,
  CreateBoxVertexData,
  Matrix,
  Mesh,
  PBRMaterial,
  type Scene,
  TransformNode,
  type VertexData,
} from '@babylonjs/core';
import { detailSurface } from '../scene/SurfaceMaterials';
import { animateDoor } from './PressureDoors';

const stock = new WeakMap<Scene, Mesh>();
// One machined leaf shared by every partition and pressure collar in the scene.
function leaf(scene: Scene) {
  const existing = stock.get(scene);
  if (existing && !existing.isDisposed()) return existing;
  const source = new Mesh('master_pressure_leaf', scene);
  const mat = new PBRMaterial('brushed titanium', scene);
  mat.metallic = 0.38;
  mat.roughness = 0.39;
  detailSurface(mat, 'fitting');
  const parts: VertexData[] = [];
  function box(x: number, y: number, w: number, h: number, d: number, tint: string) {
    const v = CreateBoxVertexData({ width: w, height: h, depth: d });
    v.transform(Matrix.Translation(x, y, 0));
    const c = Color3.FromHexString(tint).toLinearSpace();
    v.colors = Array.from({ length: (v.positions?.length ?? 0) / 3 }, () => [
      c.r,
      c.g,
      c.b,
      1,
    ]).flat();
    parts.push(v);
  }
  box(0.46, 1.2, 0.92, 2.39, 0.106, '#abb6b9');
  box(0.055, 1.2, 0.11, 2.39, 0.15, '#283d49');
  box(0.114, 1.17, 0.025, 2.18, 0.157, '#ffaf56');
  box(0.52, 1.62, 0.57, 0.63, 0.13, '#303f4d');
  box(0.52, 1.62, 0.48, 0.51, 0.147, '#276071');
  box(0.52, 0.285, 0.68, 0.26, 0.13, '#506370');
  for (const y of [2.07, 2.14, 2.21]) box(0.53, y, 0.47, 0.02, 0.124, '#4c5759');
  parts[0].merge(parts.slice(1)).applyToMesh(source);
  source.material = mat;
  source.isVisible = source.isPickable = false;
  source.receiveShadows = true;
  stock.set(scene, source);
  return source;
}

export function slidingGate(
  parent: TransformNode,
  kind: 'street' | 'internal' | 'bridge' | 'tube',
  x: number,
  y: number,
  z: number,
  yaw: number
) {
  const scene = parent.getScene();
  const root = new TransformNode('gate_' + kind, scene);
  root.parent = parent;
  root.position.set(x, y, z);
  root.rotation.y = yaw;
  const panels = [-1, 1].map((side) => {
    const pivot = new TransformNode('leaf_' + side, scene);
    pivot.parent = root;
    const mesh = leaf(scene).createInstance('door_' + kind + '_' + side);
    mesh.parent = pivot;
    mesh.rotation.y = side < 0 ? Math.PI : 0;
    mesh.metadata = { slidingDoor: kind, side };
    mesh.isVisible = mesh.isPickable = mesh.checkCollisions = true;
    return pivot;
  });
  const door = {
    root,
    panels,
    z: 0,
    offset: 0,
    stroke: 0.965,
    range: kind === 'internal' ? 1.75 : 2.5,
  };
  animateDoor(door);
  // A route may be reassigned mid-slide. Start a reconnected lock closed
  // even when its panels were hidden while an occupant was passing through.
  root.onEnabledStateChangedObservable.add((enabled) => {
    if (enabled || !door.offset) return;
    door.offset = 0;
    for (const panel of panels) panel.position.x = 0;
  });
  return root;
}
