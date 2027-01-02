import { expect, it } from 'vitest';
import { effectScope, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { useBuildHeightReferences } from '@/views/gui/useBuildHeightReferences';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { newBiosphere, newHabitat } from '@/models/biology/Biosphere';
it('offers a living dome floor only when it has finished growing and is healthy', async () => {
  setActivePinia(createPinia());
  const b = useBuildingStore(),
    p = useProductionStore(),
    c = useColonyStore(),
    h = useBuildHeightStore();
  c.aim = { x: 0, z: 0 };
  b.placedBuildings.push({
    id: 'dome',
    blueprintId: 'living_dome_01',
    position: { x: 4, y: 10, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'test',
  });
  p.data.biology = newBiosphere();
  p.data.biology.beds.dome = newHabitat('dome');
  const scope = effectScope();
  scope.run(() => useBuildHeightReferences());
  expect(h.references.some((r) => r.id === 'site:dome')).toBe(false);
  p.data.biology.beds.dome.growth = 1;
  await nextTick();
  expect(h.references.find((r) => r.id === 'site:dome')?.floor).toBe(0.11);
  h.enabled = true;
  h.resolve(10, 0);
  h.match('site:dome');
  const chosen = h.level;
  b.placedBuildings[0].position.y = 11;
  await nextTick();
  expect(h.reference).toBe('');
  expect(h.level).toBe(chosen);
  p.data.biology.beds.dome.health = 0;
  await nextTick();
  expect(h.references.some((r) => r.id === 'site:dome')).toBe(false);
  scope.stop();
});
