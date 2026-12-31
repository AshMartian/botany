import type { MaterialDefines } from '@babylonjs/core';

/** Register light slots before first shader preparation so later activation cannot
 * change the insertion order of equivalent PBR define keys. */
export function terrainLightDefaults(maximum: number): Record<string, boolean> {
  // Room lights can raise the standard four-light limit to five after creation.
  // False declarations reserve names only, not shader work or light slots.
  const slots = Math.max(5, Math.min(16, Math.floor(maximum) || 0));
  const defaults: Record<string, boolean> = {};
  for (let i = 0; i < slots; i++)
    for (const kind of [
      'LIGHT',
      'POINTLIGHT',
      'DIRLIGHT',
      'SPOTLIGHT',
      'HEMILIGHT',
      'AREALIGHT',
      'CLUSTLIGHT',
    ])
      defaults[kind + i] = false;
  return defaults;
}

/** Predeclared slots can bypass Babylon's lazy-slot rebuild trigger. Include any
 * subsequently prepared shadow/type fields through its public rebuild method. */
export function finishTerrainLightDefines(defines: MaterialDefines): void {
  if (defines.isDirty) defines.rebuild();
}
