import { Mesh, PBRMaterial, type AbstractMesh, type TransformNode } from '@babylonjs/core';

// Interior LOD and furniture can attach new bulbs after sunset. Each receives
// the same site's current level immediately, independently of other sites.
type Circuit = { level: number; lamps: Map<PBRMaterial, number> };
const circuits = new WeakMap<TransformNode, Circuit>();
function circuit(root: TransformNode) {
  let state = circuits.get(root);
  if (!state) {
    state = { level: 1, lamps: new Map() };
    circuits.set(root, state);
  }
  return state;
}

export function setGrowLights(root: TransformNode, level: number) {
  const state = circuit(root);
  state.level = level;
  for (const [material, strength] of state.lamps) material.emissiveIntensity = strength * level;
}

export function registerGrowLight(root: TransformNode, material: PBRMaterial) {
  const state = circuit(root);
  if (state.lamps.has(material)) return;
  state.lamps.set(material, material.emissiveIntensity);
  material.emissiveIntensity *= state.level;
  material.onDisposeObservable.addOnce(() => state.lamps.delete(material));
}

// Share geometry, never change the material of a whole instanced district.
// Retain the player's chosen colour and brightness, including Off.
export function localGrowLight(root: TransformNode, mesh: AbstractMesh) {
  const source = mesh.material;
  if (!(source instanceof PBRMaterial) || !source.metadata?.growLamp || !(mesh instanceof Mesh))
    return;
  const lamp = source.clone(mesh.name + '_grow_light');
  mesh.material = lamp;
  registerGrowLight(root, lamp);
  mesh.onDisposeObservable.addOnce(() => lamp.dispose(false, false));
}
