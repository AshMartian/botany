import type { AbstractMesh } from '@babylonjs/core';
import { toRaw } from 'vue';

/** Register visible object geometry with its scene's sun, including while Low disables rendering. */
export function registerObjectShadow(mesh: AbstractMesh): void {
  const generator = globalThis.shadowGenerator;
  const caster = toRaw(mesh);
  if (
    !generator ||
    toRaw(generator.getLight().getScene()) !== toRaw(caster.getScene()) ||
    caster.getTotalVertices() === 0
  )
    return;

  // Vue wraps the Game/scene held by LevelPage. Babylon render lists need raw mesh identities.
  generator.addShadowCaster(caster, false);
  // Capture the owner so unloading an old scene cannot remove casters from a newer sun.
  caster.onDisposeObservable.addOnce(() => generator.removeShadowCaster(caster, false));
}
