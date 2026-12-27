// Inline the small tiles so the workshop and offline GLB writer share the same bytes.
import Satin from '@/assets/terr-a/Satin.png?inline';
import Carbon from '@/assets/terr-a/Carbon.png?inline';
import Hazard from '@/assets/terr-a/Hazard.png?inline';
import Lichen from '@/assets/terr-a/Lichen.png?inline';
import Chevron from '@/assets/terr-a/Chevron.png?inline';
import Honeycomb from '@/assets/terr-a/Honeycomb.png?inline';

const maps = { Satin, Carbon, Hazard, Lichen, Chevron, Honeycomb };
export function hullNormal(finish: string) {
  return Object.hasOwn(maps, finish) ? maps[finish as keyof typeof maps] : Satin;
}
