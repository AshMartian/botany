import { useColonyStore } from '@/stores/colonyStore';
import { resetCharacterRig } from '@/models/common/character/RigOrigin';
import { AbstractMesh, TransformNode, type AnimationGroup, type Scene } from '@babylonjs/core';
import ContainerManager from '@/models/scene/ContainerManager';
import { mountTerrA } from '@/models/common/character/TerrA';
import { fittedFrame, equipment } from '@/models/common/character/Workshop';
import { mountEmotePose } from './EmotePose';
import type { PeerPose } from './SharedActions';
const fabricationQueues = new WeakMap<Scene, (() => void)[]>();
function nextAvatar(scene: Scene, work: () => void) {
  if (scene.isDisposed) {
    work();
    return;
  }
  let queue = fabricationQueues.get(scene);
  if (!queue) {
    queue = [];
    fabricationQueues.set(scene, queue);
    const observer = scene.onAfterRenderObservable.add(() => {
      queue!.shift()?.();
      if (!queue!.length) {
        scene.onAfterRenderObservable.remove(observer);
        scene.onDisposeObservable.remove(disposeObserver);
        fabricationQueues.delete(scene);
      }
    });
    const disposeObserver = scene.onDisposeObservable.addOnce(() => {
      scene.onAfterRenderObservable.remove(observer);
      fabricationQueues.delete(scene);
      for (const finish of queue!) finish();
      queue!.length = 0;
    });
  }
  queue.push(work);
}
/** All peers use the already-loaded local rig; no peer-supplied asset URL exists. */
export async function remoteAvatar(
  scene: Scene,
  parent: TransformNode,
  read: () => PeerPose | undefined
) {
  const path = import.meta.env.VUE_APP_RESOURCES_PATH + 'graphics/characters/';
  await new Promise<void>((resolve) => nextAvatar(scene, resolve));
  if (scene.isDisposed || parent.isDisposed()) return;
  const entries = await ContainerManager.getContainer('SpaceGirl.glb', path);
  if (!entries) return;
  if (scene.isDisposed || parent.isDisposed()) {
    entries.dispose();
    return;
  }
  const root = entries.rootNodes[0] as AbstractMesh;
  root.id = root.name = 'shared-rig-' + read()?.id;
  const source = root.getChildMeshes().find((mesh) => mesh.name === 'Body');
  if (!source) {
    entries.dispose();
    return;
  }
  resetCharacterRig(root, source);
  root.parent = parent;
  // Match Character: half the1.78m collision body plus its0.13m rig offset.
  root.position.y = -1.02;
  for (const mesh of root.getChildMeshes()) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
  }
  entries.animationGroups.forEach((group) => {
    group.name = group.name + '_' + read()?.id;
    group.stop();
    group.weight = 0;
  });
  const skeleton = entries.skeletons[0];
  if (!skeleton) {
    entries.dispose();
    return;
  }
  const colony = useColonyStore();
  mountTerrA(root, skeleton, entries.animationGroups, () =>
    fittedFrame(
      { ...(read()?.appearance ?? {}), core: colony.activeCore },
      equipment(100, true, true, true)
    )
  );
  const emote = mountEmotePose(root, skeleton, () => read()?.emote);
  let playing: AnimationGroup | undefined;
  const update = (moving: boolean, visible = true) => {
    root.setEnabled(visible);
    if (!visible) {
      playing?.stop();
      playing = undefined;
      return;
    }
    const pose = read()?.emote;
    const name = moving && !pose ? 'Walk_' : 'Idle_';
    const next = entries.animationGroups.find((group) => group.name.startsWith(name));
    if (next && next !== playing) {
      if (playing) {
        playing.stop();
        playing.weight = 0;
      }
      playing = next;
      next.weight = 1;
      next.start(true);
    }
    root.position.y = -1.02;
    emote();
  };
  parent.onDisposeObservable.addOnce(() => entries.dispose());
  return { update };
}
