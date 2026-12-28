import { AbstractMesh, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import type { MiniMapMarkerTarget } from './MiniMapMarkers';

type EntranceNode = TransformNode | AbstractMesh;
const registries = new WeakMap<Scene, EntranceMarkerRegistry>();

function preview(node: EntranceNode): boolean {
  for (
    let parent: EntranceNode | null = node;
    parent;
    parent = parent.parent as EntranceNode | null
  ) {
    if (/^(ghost_|template_|master_)/.test(parent.name)) return true;
  }
  return false;
}

/** Metadata-only anchor at a model's actual threshold; never a building-centre estimate. */
export function addEntranceAnchor(
  root: TransformNode,
  prefix: string,
  point: { x: number; y: number; z: number },
  label: string
): TransformNode | null {
  if (!prefix.startsWith('placed_')) return null;
  const anchor = new TransformNode(prefix + '_navigation_entrance', root.getScene());
  anchor.parent = root;
  anchor.position.copyFromFloats(point.x, point.y, point.z);
  anchor.metadata = { navigationEntrance: { important: true, label } };
  entranceMarkers(root.getScene()).add(anchor);
  return anchor;
}

/** One initial discovery, then scene lifecycle events; no repeated scene-wide marker scan. */
export class EntranceMarkerRegistry {
  private nodes = new Set<EntranceNode>();
  private disposed = false;

  constructor(private readonly scene: Scene) {
    for (const node of scene.transformNodes) this.add(node);
    for (const mesh of scene.meshes) this.add(mesh);
    const transformAdded = scene.onNewTransformNodeAddedObservable.add((node) => this.add(node));
    const meshAdded = scene.onNewMeshAddedObservable.add((mesh) => this.add(mesh));
    const transformRemoved = scene.onTransformNodeRemovedObservable.add((node) =>
      this.nodes.delete(node)
    );
    const meshRemoved = scene.onMeshRemovedObservable.add((mesh) => this.nodes.delete(mesh));
    scene.onDisposeObservable.addOnce(() => {
      this.disposed = true;
      this.nodes.clear();
      scene.onNewTransformNodeAddedObservable.remove(transformAdded);
      scene.onNewMeshAddedObservable.remove(meshAdded);
      scene.onTransformNodeRemovedObservable.remove(transformRemoved);
      scene.onMeshRemovedObservable.remove(meshRemoved);
      registries.delete(scene);
    });
  }

  add(node: EntranceNode): void {
    if (this.disposed || node.isDisposed() || node.getScene() !== this.scene) return;
    if (
      node.metadata?.navigationEntrance?.important === true ||
      node.name.includes('Door_detected')
    ) {
      this.nodes.add(node);
    }
  }

  targets(): MiniMapMarkerTarget[] {
    if (this.disposed) return [];
    const targets: MiniMapMarkerTarget[] = [];
    for (const node of this.nodes) {
      if (node.isDisposed()) {
        this.nodes.delete(node);
        continue;
      }
      if (!node.isEnabled() || preview(node)) continue;
      // Origin/placement can change before another world render (for example behind the atlas).
      node.computeWorldMatrix(true);
      const position = node.getAbsolutePosition();
      if (![position.x, position.y, position.z].every(Number.isFinite)) continue;
      const point = WorldManager.toGlobal(new Vector3(position.x, position.y, position.z));
      targets.push({
        id: `entrance:${node.uniqueId}`,
        kind: 'entrance',
        label: node.metadata?.navigationEntrance?.label ?? 'Airlock',
        point: { x: point.x, z: point.z },
      });
    }
    return targets;
  }
}

export function entranceMarkers(scene: Scene): EntranceMarkerRegistry {
  let registry = registries.get(scene);
  if (!registry) {
    registry = new EntranceMarkerRegistry(scene);
    registries.set(scene, registry);
  }
  return registry;
}
