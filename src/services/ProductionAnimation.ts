import { PBRMaterial, TransformNode, Vector3, type Scene } from '@babylonjs/core';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { printArmFor, posePrintArm } from '@/models/building/ProductionRig';
import {
  PRODUCTION_CYCLE_SECONDS,
  type ProductionSite,
  type ProductionUnit,
} from '@/models/machines/Production';
import { createPrintedItem, revealPrintedLayers } from './PrintedItem';

type Activity = { state: string; rate: number };
interface View {
  root: TransformNode;
  phase: number;
  progress: number;
  elapsed: number;
  key: string;
  preview?: TransformNode;
  request: number;
  failed?: boolean;
}

/** Per-scene presentation lifetime; no simulation writes and no particle timers. */
export function productionAnimator(scene: Scene) {
  const views = new Map<string, View>();
  function dispose(view: View) {
    view.request++;
    view.preview?.dispose(false);
  }
  return {
    update(
      site: ProductionSite,
      unit: ProductionUnit | undefined,
      activity: Activity,
      seconds: number
    ) {
      const root = scene.getTransformNodeByName('placed_' + site.id + '_root');
      if (!root || root.isDisposed()) return;
      let v = views.get(site.id);
      if (!v || v.root !== root) {
        if (v) dispose(v);
        v = { root, phase: 0, progress: -1, elapsed: 0, key: '', request: 0 };
        views.set(site.id, v);
      }
      const active = activity.rate > 0;
      const dt = Math.max(0, Math.min(0.1, seconds));
      v.phase += dt * activity.rate * Math.PI;
      if (site.blueprintId === 'replicator_01') {
        const rig = printArmFor(root);
        if (!rig) return;
        const recipe = unit?.recipeId && CraftingRegistry.getById(unit.recipeId);
        const key = recipe ? recipe.outputItemId : '';
        if (v.key !== key) {
          dispose(v);
          v.preview = undefined;
          v.key = key;
          v.failed = false;
          if (key) {
            const request = v.request,
              view = v;
            void createPrintedItem(key, scene)
              .then((model) => {
                if (scene.isDisposed || view.request !== request || view.root.isDisposed()) {
                  model.dispose(false);
                  return;
                }
                view.preview = model;
                model.parent = rig.root.parent;
                model.position.set(0.248, 0.94, 0);
                model.setEnabled(false);
              })
              .catch((error) => {
                if (!scene.isDisposed && view.request === request) {
                  view.failed = true;
                  console.warn('Unable to create print preview', error);
                }
              });
          }
        }
        if (v.progress !== unit?.progress) {
          v.progress = unit?.progress ?? 0;
          v.elapsed = 0;
        }
        if (active) v.elapsed = Math.min(1, v.elapsed + dt * activity.rate);
        const completed = unit?.status === 'Batch order complete';
        const fraction = completed
          ? 1
          : Math.min(0.999, Math.max(0.015, (v.progress + v.elapsed) / PRODUCTION_CYCLE_SECONDS));
        const height = (v.preview?.metadata.height ?? 0.25) * fraction;
        const visible = !!key && (!!unit?.batches || (unit?.progress ?? 0) > 0 || completed);
        if (v.preview) {
          v.preview.setEnabled(visible);
          revealPrintedLayers(v.preview, height);
        }
        // Contour passes at the current layer, followed by a small raster infill.
        const width = Math.min(0.2, (v.preview?.metadata.width ?? 0.3) / 2);
        const depth = Math.min(0.2, (v.preview?.metadata.depth ?? 0.3) / 2);
        const target = new Vector3(
          0.248 + width * Math.sin(v.phase * 2),
          0.956 + height,
          depth * Math.sin(v.phase * 4)
        );
        posePrintArm(rig, target, v.phase, active && visible);
        rig.root.metadata = {
          ...rig.root.metadata,
          mechanismActivity: activity.state,
          mechanismRate: activity.rate,
          mechanismPhase: v.phase,
          printItem: key,
          printFraction: fraction,
        };
      } else {
        const pump = site.blueprintId === 'water_extractor_01';
        const drive = scene.getTransformNodeByName(
          'placed_' + site.id + (pump ? '_pump_drive' : '_refinery_drive')
        );
        if (!drive) return;
        if (pump) drive.position.y = 0.1 * Math.sin(v.phase * 2);
        else drive.rotation.y = v.phase;
        drive.metadata = {
          ...drive.metadata,
          mechanismActivity: activity.state,
          mechanismRate: activity.rate,
          mechanismPhase: v.phase,
        };
        for (const mesh of root.getChildMeshes()) {
          const m = mesh.material;
          if (m instanceof PBRMaterial && (m.name.endsWith('_amber') || m.name.endsWith('_cyan')))
            m.emissiveIntensity = active ? 1.25 + 0.3 * Math.sin(v.phase * 2) : 0.12;
        }
      }
    },
    retain(live: Set<string>) {
      for (const [id, view] of views)
        if (!live.has(id)) {
          dispose(view);
          views.delete(id);
        }
    },
    dispose() {
      views.forEach(dispose);
      views.clear();
    },
  };
}
