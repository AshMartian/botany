import { crewCasters } from './CrewShadows';
import { detailModel } from '@/models/scene/SurfaceMaterials';
import type { CrewRecipe } from '@/models/common/character/wardrobe.mjs';
import { fitHelmet, headJoint } from './CrewHelmet';
import { crewMotion } from './CrewMotion';
import { AnimationGroup, TransformNode, Scene, AssetContainer } from '@babylonjs/core';
export function actor(
  scene: Scene,
  source: AssetContainer,
  name: string,
  human = false,
  recipe?: CrewRecipe
) {
  const instance = source.instantiateModelsToScene((n) => name + ' / ' + n, false, {
    doNotInstantiate: true,
  });
  const root = new TransformNode(name, scene);
  for (const node of instance.rootNodes) node.parent = root;
  const meshes = root.getChildMeshes();
  for (const m of meshes) {
    detailModel(m);
    m.isPickable = false;
    m.checkCollisions = false;
    m.receiveShadows = true;
  }
  if (globalThis.shadowGenerator) {
    for (const m of crewCasters(meshes)) globalThis.shadowGenerator.addShadowCaster(m, false);
  }
  const head = human && headJoint(instance);
  const helmet = head
    ? fitHelmet(
        root,
        head,
        source.meshes.some((m) => m.name.startsWith('headphones')),
        recipe?.signal,
        recipe?.torso === 'eclipse'
      )
    : undefined;
  const nodes = new Map<string, TransformNode>();
  for (const bone of instance.skeletons.flatMap((s) => s.bones)) {
    const node = bone.getTransformNode();
    if (node) nodes.set(bone.name.split(' / ').pop()?.split(':').pop() ?? '', node);
  }
  const pose = recipe ? crewMotion(root, nodes, helmet) : undefined;
  const groups = instance.animationGroups;
  const find = (match: RegExp) => groups.find((g) => match.test(g.name.split(' / ').pop() ?? ''));
  const idle = find(/idle|stand|breath/i) ?? groups[0];
  const walk = find(/walk|locomotion/i) ?? find(/run/i);
  const run = find(/run|sprint/i) ?? walk;
  let current: AnimationGroup | undefined;
  function move(speed: number) {
    const next = (speed > 2.4 ? run : speed > 0.08 ? walk : idle) ?? idle;
    if (next !== current) {
      current?.stop();
      current = next;
      next.start(true);
    }
    next.speedRatio =
      next === idle ? 1 : Math.min(1.6, Math.max(0.65, speed / (next === run ? 4 : 1.25)));
  }
  move(0);
  return {
    root,
    move,
    pose,
    helmet,
    walk: !!walk,
    dispose() {
      for (const m of root.getChildMeshes())
        globalThis.shadowGenerator?.removeShadowCaster(m, false);
      instance.dispose();
      root.dispose();
    },
  };
}
