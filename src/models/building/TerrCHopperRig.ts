import { Material, Mesh, MeshBuilder, TransformNode } from '@babylonjs/core';

/** Shared closed gate for previews, templates and the live discharge controller. */
export function buildTerrCHopperGate(root: TransformNode, prefix: string, material: Material) {
  const scene = root.getScene();
  const hinge = new TransformNode(prefix + '_hopper_gate_hinge', scene);
  hinge.parent = root;
  hinge.position.set(0.15, 1.55, -1.75);
  const gate = MeshBuilder.CreateBox(
    prefix + '_hopper_gate',
    { width: 1.4, height: 0.5, depth: 0.1 },
    scene
  );
  gate.parent = hinge;
  gate.position.y = -0.25;
  gate.material = material;
  gate.isPickable = gate.checkCollisions = false;
  gate.receiveShadows = true;
  gate.metadata = { decorative: true, terrCHopper: true };
  return hinge;
}

/** One merged, open receiving tray; coordinates stay within the home footprint. */
export function buildTerrCReceiver(root: TransformNode, prefix: string, material: Material) {
  const scene = root.getScene();
  const parts = [
    [0.15, 0.12, -1.65, 0.8, 0.04, 0.3],
    [-0.23, 0.2, -1.65, 0.04, 0.2, 0.3],
    [0.53, 0.2, -1.65, 0.04, 0.2, 0.3],
    [0.15, 0.2, -1.78, 0.8, 0.2, 0.04],
    [0.15, 0.2, -1.52, 0.8, 0.2, 0.04],
  ].map(([x, y, z, width, height, depth], i) => {
    const mesh = MeshBuilder.CreateBox(prefix + '_part' + i, { width, height, depth }, scene);
    mesh.position.set(x, y, z);
    mesh.material = material;
    return mesh;
  });
  const tray = Mesh.MergeMeshes(parts, true, true)!;
  tray.name = prefix + '_receiver';
  tray.parent = root;
  tray.material = material;
  tray.isPickable = tray.checkCollisions = false;
  tray.receiveShadows = true;
  tray.metadata = { decorative: true, terrCReceiver: true };
  return tray;
}
