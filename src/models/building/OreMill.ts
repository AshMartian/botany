import {
  InstancedMesh,
  Mesh,
  PBRMaterial,
  Scene,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import { detailSurface, getSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import Prefabs from '@/models/scene/Prefabs';

import { defaultPose, type MachinePose } from './FactoryLayout';
export { bayZ, millLane, millStation } from './FactoryLayout';
export const rollerTop = 1.238 + 0.212 / 2;
const model = '/resources/graphics/prefabs/building/ore-mill.glb';

// The cabinet inside each mill is a permanent part of the factory batch.
// The detailed shell never replaces the collider or changes the automation target.
async function loadMill(scene: Scene) {
  const container = await Prefabs.loadAssetContainer(model);
  const glb = container?.meshes.find((m) => m instanceof Mesh && m.getTotalVertices() > 0);
  if (
    !(glb instanceof Mesh) ||
    glb.getScene() !== scene ||
    scene.isDisposed ||
    !(glb.material instanceof PBRMaterial)
  )
    return;
  // Flatten the glTF coordinate conversion once. The master and both sides
  // of every factory must have the same handedness for hardware instancing.
  const geometry = VertexData.ExtractFromMesh(glb, true, true);
  geometry.transform(glb.computeWorldMatrix(true));
  const source = new Mesh('Ore mill master', scene);
  geometry.applyToMesh(source);
  source.sideOrientation = glb.sideOrientation;
  source.isVisible = source.isPickable = false;
  source.receiveShadows = true;
  const finish = new PBRMaterial('Ore mill enamel', scene);
  finish.metallic = glb.material.metallic;
  finish.roughness = glb.material.roughness;
  detailSurface(finish, 'casting');
  source.material = finish;
  return source;
}

type MillMount = MachinePose & { index: number };
type Site = { detail?: InstancedMesh[]; close: boolean; slots: MillMount[] };
const factories = new WeakMap<Scene, Map<TransformNode, Site>>();

function registry(scene: Scene) {
  const sites = new Map<TransformNode, Site>();
  factories.set(scene, sites);
  scene.onDisposeObservable.addOnce(() => factories.delete(scene));
  let requested = false;
  let master: Mesh | undefined;
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera || !sites.size) return;
    const eye = camera.parent ? camera.globalPosition : camera.position;
    const quality = getSurfaceQuality(scene);
    const enter = quality === 'high' ? 14 : 10;
    for (const [root, site] of sites) {
      const range = site.close ? enter + 3 : enter;
      const close =
        quality !== 'low' &&
        root.isEnabled() &&
        Vector3.DistanceSquared(eye, root.position) < range * range;
      if (site.close !== close) {
        site.close = close;
        site.detail?.forEach((m) => m.setEnabled(close));
      }
      if (!close || site.detail || !site.slots.length) continue;
      if (!requested) {
        requested = true;
        void loadMill(scene)
          .then((mesh) => {
            master = mesh;
          })
          .catch((error) => console.warn('Using factory mill cabinets', error));
      }
      if (!master) continue;
      const source = master;
      site.detail = site.slots.map(({ index, x, z, turn }) => {
        const instance = source.createInstance(root.name + '_mill_' + index);
        instance.parent = root;
        instance.position.set(x, rollerTop, z);
        instance.rotation.y = (turn * Math.PI) / 2;
        instance.isVisible = true;
        instance.isPickable = false;
        instance.metadata = { ...root.metadata, oreMill: true, factoryBay: index };
        registerObjectShadow(instance);
        return instance;
      });
    }
  });
  return sites;
}

export function setMillSlots(root: TransformNode, slots: MillMount[]) {
  const site = factories.get(root.getScene())?.get(root);
  if (
    !site ||
    (site.slots.length === slots.length &&
      slots.every(({ index, x, z, turn }, i) => {
        const old = site.slots[i];
        return old.index === index && old.x === x && old.z === z && old.turn === turn;
      }))
  )
    return;
  site.detail?.forEach((part) => part.dispose(false, false));
  site.detail = undefined;
  site.slots = slots;
}

export function equipFactory(root: TransformNode, slots = [1, 4]) {
  const scene = root.getScene();
  const sites = factories.get(scene) ?? registry(scene);
  sites.set(root, {
    close: false,
    slots: slots.map((index) => ({ index, ...defaultPose(index) })),
  });
  root.onDisposeObservable.addOnce(() => sites.delete(root));
}
