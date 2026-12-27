import type { AbstractMesh, ShadowGenerator } from '@babylonjs/core';
import { toRaw } from 'vue';

const closedCasters = new WeakMap<ShadowGenerator, WeakSet<AbstractMesh>>();

/** Register visible object geometry with its scene's sun, including while Low disables rendering. */
export function registerObjectShadow(mesh: AbstractMesh, closedSolid = false): void {
  const generator = globalThis.shadowGenerator;
  const caster = toRaw(mesh);
  if (
    !generator ||
    toRaw(generator.getLight().getScene()) !== toRaw(caster.getScene()) ||
    caster.getTotalVertices() === 0
  )
    return;

  // Vue wraps the Game/scene held by LevelPage. Babylon render lists need raw mesh identities.
  if (closedSolid) {
    let closed = closedCasters.get(generator);
    if (!closed) {
      closed = new WeakSet<AbstractMesh>();
      closedCasters.set(generator, closed);
      const members = closed;
      generator.onBeforeShadowMapRenderMeshObservable.add((drawing) => {
        if (!members.has(drawing)) return;
        // Match Babylon's forceBackFacesOnly mode for these closed solids only.
        // Their back surface casts the same silhouette without the coplanar top
        // self-shadowing into a striped square. Other casters retain their state;
        // Babylon establishes it anew before each draw. No global bias change.
        drawing
          .getScene()
          .getEngine()
          .setState(true, 0, false, true, drawing.material?.cullBackFaces ?? true);
      });
    }
    closed.add(caster);
  }
  generator.addShadowCaster(caster, false);
  // Capture the owner so unloading an old scene cannot remove casters from a newer sun.
  caster.onDisposeObservable.addOnce(() => generator.removeShadowCaster(caster, false));
}
