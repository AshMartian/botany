import '@/stores/terrainStore';
import { beforeEach, it, expect, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import type BuildingPlacementService from '@/services/BuildingPlacementService';
import { BuildingPlacementInteractionHandler } from '@/services/interactionHandlers/BuildingPlacementInteractionHandler';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMaterialStore } from '@/stores/materialStore';

function caption(routeConflict = '') {
  const handler = new BuildingPlacementInteractionHandler({
    routeConflict,
  } as BuildingPlacementService);
  return handler.getActions()[0];
}
beforeEach(() => {
  setActivePinia(createPinia());
  useColonyStore().aim = { x: 5, z: 2 };
  const b = useBuildingStore();
  b.isPlacing = true;
  b.canPlace = false;
  b.canPlan = true;
  b.selectedBlueprintId = 'replicator_01';
  b.earthworksPreview = { regolithNeeded: 4, regolithYield: 0 };
  vi.spyOn(useMaterialStore(), 'count').mockReturnValue(3);
});

it('quotes the shortfall for a clear site and charges only the fill on a kit', () => {
  const b = useBuildingStore();
  expect(caption()).toMatchObject({
    text: 'Need 4 more Regolith',
    detail: 'Leveling costs 4 Regolith.',
    disabled: true,
  });
  b.placingFromInventoryStackId = 'funded-kit';
  expect(caption().text).toBe('Need 1 more Regolith');
  b.canPlace = true;
  expect(caption()).toMatchObject({
    text: 'Build Replicator · Use 4 Regolith for fill',
    detail: 'Use 4 Regolith for fill',
    disabled: false,
  });
  expect(b.earthworksPreview.regolithNeeded).toBe(4);
});
it('prioritizes the specific rerouting action over fill costs and stops showing it on a missed ray', () => {
  const reason = 'Power line in the way · select the line to reroute';
  useBuildingStore().canPlan = false;
  expect(caption(reason)).toMatchObject({ text: reason, disabled: true });
  expect(caption().text).toBe('Move to clear ground');
  useColonyStore().aim = null;
  expect(caption(reason).text).toBe('Aim at the ground');
});
