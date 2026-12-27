import { Color3, type PBRMaterial, type TransformNode } from '@babylonjs/core';
import { assetFinishes, type AssetSettings, type AssetSpec } from './AssetSettings';

// Keep authored materials untouched. MachineParts batches equal finishes even
// across floors of a tower, but a preview never shares ownership with the site.
export function assetPalette<Palette extends Record<string, PBRMaterial>>(
  root: TransformNode,
  source: Palette
) {
  const cache = new Map<string, PBRMaterial>();
  root.onDisposeObservable.addOnce(() => {
    for (const material of cache.values()) material.dispose(false, false);
    cache.clear();
  });
  return (spec: AssetSpec<keyof Palette & string>, values?: AssetSettings): Palette => {
    if (!values) return source;
    const patches = assetFinishes(spec, values);
    const next: Record<string, PBRMaterial> = { ...source };
    for (const slot of Object.keys(patches) as (keyof Palette & string)[]) {
      const patch = patches[slot];
      if (!patch) continue;
      const id = slot + JSON.stringify(patch);
      let mat = cache.get(id);
      if (!mat) {
        const original = source[slot];
        mat = original.clone(original.name + '_custom_' + cache.size);
        if (patch.color) mat.albedoColor = Color3.FromHexString(patch.color).toLinearSpace();
        if (patch.color || patch.emission !== undefined)
          mat.emissiveColor = mat.albedoColor.scale(patch.emission ?? 0.095);
        if (patch.roughness !== undefined) mat.roughness = patch.roughness;
        if (patch.metallic !== undefined) mat.metallic = patch.metallic;
        cache.set(id, mat);
      }
      next[slot] = mat;
    }
    return next as Palette;
  };
}
