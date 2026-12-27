import { SOL } from '@/services/Residents';
import type { Habitat } from './Biosphere';

function limitLife(h: Habitat) {
  const remaining = h.health ?? 1;
  if (remaining >= 0.25) return;
  h.forest = Math.min(h.forest, 4 * remaining);
  h.pollinators = Math.min(h.pollinators, Math.floor(24 * remaining));
  if (!remaining) {
    h.garden?.plots.fill(null);
    delete h.flowers;
    delete h.plants;
    h.nutrients = h.fruit = h.pods = 0;
  }
}

// Each cubic metre of newly removed root-bearing ground costs one
// percentage point of root integrity and half a point of shell health.
export function injureDome(h: Habitat, volume: number) {
  if (h.health === 0 || !Number.isFinite(volume) || volume <= 0) return;
  h.rootIntegrity = Math.max(0, (h.rootIntegrity ?? 1) - volume / 100);
  h.health = Math.max(0, (h.health ?? 1) - volume / 200);
  limitLife(h);
}

// Feeding repairs a severed mat in one sol. Fully severed, an unfed shell
// withers four times as fast. Young spores still have seed reserves.
export function sustainDome(h: Habitat) {
  const health = h.health ?? 1;
  if (health > 0) {
    const roots = h.rootIntegrity ?? 1;
    if (h.nutrients > 0 && roots < 1) h.rootIntegrity = Math.min(1, roots + 1 / SOL);
    if (h.growth < 1) return;
    const change = h.nutrients > 0 ? 1 / SOL : -(1 + 3 * (1 - roots)) / (4 * SOL);
    h.health = Math.min(1, health + change);
    if (h.health < 1e-10) h.health = 0;
  }
  limitLife(h);
}
