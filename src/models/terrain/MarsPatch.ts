import { parseRaw16BitHeightmap } from './HeightmapParser';

// Raw Mars tiles are immutable base elevations. Save-specific edits are applied
// later by TerrainChunk. Never put generated or excavated heights in this cache.
const namespace = 'terraform-mars-128-v1';
const capacity = 64; // 2 MiB of elevations. More than the live chunk budget.

async function download(url: string, timeout: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw Error('Heightmap HTTP ' + response.status);
    return await response.arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
}

function decode(bytes: ArrayBuffer) {
  if (bytes.byteLength !== 128 * 128 * 2)
    throw Error('Invalid Mars patch size ' + bytes.byteLength);
  return parseRaw16BitHeightmap(bytes).data;
}

export async function marsPatch(x: number, z: number) {
  // Patch names use northing first.
  const url = `https://ashmartian.com/mars/patch_${z}_${x}.raw`;
  let cache: Cache | undefined;
  try {
    cache = await globalThis.caches?.open(namespace);
    const saved = await cache?.match(url);
    if (saved) return decode(await saved.arrayBuffer());
  } catch {
    // Storage can be denied, evicted or incomplete. Fetch the original.
  }

  let bytes: ArrayBuffer;
  try {
    bytes = await download(url, 5000);
  } catch (error) {
    // A slow connection gets more time on the second request. A hard
    // offline failure still reaches the deterministic fallback immediately.
    if ((error as Error)?.name !== 'AbortError') throw error;
    bytes = await download(url, 12000);
  }
  const grid = decode(bytes);
  if (cache) {
    try {
      // Persist before exposing the grid so even an immediate reload sees it.
      await cache.put(url, new Response(bytes));
      const keys = await cache.keys();
      for (const key of keys.slice(0, Math.max(0, keys.length - capacity))) await cache.delete(key);
    } catch {
      // Quota failure must not replace a valid tile with different terrain.
    }
  }
  return grid;
}
