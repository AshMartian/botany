import { Mesh, TransformNode, type Scene } from '@babylonjs/core';

interface Gauge {
  template: TransformNode;
  users: number;
}
const gauges = new WeakMap<Scene, Map<string, Gauge>>();

// Share geometry and materials, but keep the stock levels, transforms and culling per site.
export function gaugeInstances(
  parent: TransformNode,
  kind: string,
  build: (root: TransformNode) => void
) {
  const scene = parent.getScene();
  let cache = gauges.get(scene);
  if (!cache) gauges.set(scene, (cache = new Map()));
  let entry = cache.get(kind);
  if (!entry) {
    const template = new TransformNode('master_' + kind, scene);
    build(template);
    for (const part of template.getChildMeshes()) part.isVisible = false;
    cache.set(kind, (entry = { template, users: 0 }));
  }
  const root = new TransformNode(parent.name + '_' + kind, scene);
  root.parent = parent;
  entry.users++;
  for (const part of entry.template.getChildMeshes()) {
    if (!(part instanceof Mesh)) continue;
    const instance = part.createInstance(part.name.replace(entry.template.name, root.name));
    instance.parent = root;
    instance.isVisible = true;
    instance.isPickable = false;
    if (part.metadata) instance.metadata = { ...part.metadata };
  }
  const gauge = entry,
    templates = cache;
  root.onDisposeObservable.addOnce(() => {
    if (--gauge.users === 0) {
      templates.delete(kind);
      if (!scene.isDisposed) gauge.template.dispose();
    }
  });
  return root;
}
