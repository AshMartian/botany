import { SOL } from '@/services/Residents';
import type { Habitat } from './Biosphere';

// A growing spore can survive on its seed reserves. Once fully inflated,
// the living shell needs upkeep even before the canopy has been researched.
export function sustainDome(h: Habitat) {
  if (h.growth < 1) return;
  const health = h.health ?? 1;
  if (health > 0) {
    const change = h.nutrients > 0 ? 1 / SOL : -1 / (4 * SOL);
    h.health = Math.min(1, health + change);
    if (h.health < 1e-10) h.health = 0;
  }
  const remaining = h.health ?? 1;
  if (remaining >= 0.25) return;
  h.forest = Math.min(h.forest, 4 * remaining);
  h.pollinators = Math.min(h.pollinators, Math.floor(24 * remaining));
  if (!remaining) {
    h.garden?.plots.fill(null);
    delete h.flowers;
    h.nutrients = h.fruit = h.pods = 0;
  }
}
