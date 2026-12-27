import { catalog, dress, type CrewRecipe } from '@/models/common/character/wardrobe.mjs';

export async function loadMaster(profile: string) {
  if (!catalog.profile.includes(profile)) throw Error('Unknown body profile.');
  const response = await fetch('/resources/graphics/characters/settlers/' + profile + '.glb');
  if (!response.ok) throw Error('Cannot load ' + profile + '.');
  return new Uint8Array(await response.arrayBuffer());
}

export async function makeOutfit(recipe: CrewRecipe) {
  const bytes = dress(await loadMaster(recipe.profile), recipe);
  return new File([bytes], recipe.file, { type: 'model/gltf-binary' });
}

export function savedOutfit(data: unknown): CrewRecipe | undefined {
  if (!data || typeof data !== 'object') return;
  const r = data as CrewRecipe;
  if (
    !Object.entries(catalog).every(([key, list]) => list.includes(r[key as keyof typeof catalog]))
  )
    return;
  if (![r.height, r.width].every((value) => Number.isFinite(value) && value >= 0.8 && value <= 1.2))
    return;
  if (
    ![r.hair, r.shell, r.joint, r.accent, r.uniform, r.panel, r.trim, r.signal].every((x) =>
      /^#[0-9a-f]{6}$/i.test(x)
    )
  )
    return;
  if (!/^[a-z0-9-]+\.glb$/i.test(r.file)) return;
  return r;
}
