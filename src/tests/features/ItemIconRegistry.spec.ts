import fs from 'node:fs';
import path from 'node:path';
import { describe, test, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FALLBACK_ITEM_ICON,
  ITEM_ICON_SPECS,
  getBlueprintIcon,
  getItemDisplayName,
  getItemIconById,
  getItemIconByName,
} from '@/models/inventory/ItemIconRegistry';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, createCraftedItem } from '@/models/building/CraftingRecipe';

describe('ItemIconRegistry & Standardized Asset Coverage', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });
  test('every registered icon spec points to an existing non-empty file in public/', () => {
    for (const spec of ITEM_ICON_SPECS) {
      const diskPath = path.resolve(
        process.cwd(),
        `public/resources/graphics/textures/items/${spec.fileStem}.${spec.fileExtension ?? 'jpg'}`
      );
      expect(fs.existsSync(diskPath), `Missing icon on disk: ${diskPath}`).toBe(true);
      expect(fs.statSync(diskPath).size).toBeGreaterThan(spec.fileExtension === 'svg' ? 100 : 512);
    }
  });

  test('every blueprint and blueprint resource cost resolves to a non-fallback icon', () => {
    for (const bp of BuildRegistry.getAllBlueprints()) {
      const bpIcon = getBlueprintIcon(bp.id);
      expect(bpIcon, `Blueprint ${bp.id} fell back to unknown.jpg`).not.toBe(FALLBACK_ITEM_ICON);

      for (const resourceName of Object.keys(bp.resourceCost || {})) {
        const resIcon = getItemIconByName(resourceName);
        expect(resIcon, `Resource "${resourceName}" on ${bp.id} fell back to unknown.jpg`).not.toBe(
          FALLBACK_ITEM_ICON
        );
      }
    }
  });

  test('every crafting recipe output, created inventory item, and input ingredient resolves to a non-fallback icon', () => {
    for (const recipe of CraftingRegistry.getAllRecipes()) {
      const outputIcon = getItemIconById(recipe.outputItemId);
      expect(outputIcon, `Recipe output ${recipe.outputItemId} fell back to unknown.jpg`).not.toBe(
        FALLBACK_ITEM_ICON
      );

      const craftedItem = createCraftedItem(recipe.outputItemId, 1);
      expect(craftedItem.iconPath).toBe(outputIcon);
      expect(getItemDisplayName(recipe.outputItemId)).toBeTruthy();

      for (const inputName of Object.keys(recipe.inputs)) {
        const inputIcon = getItemIconByName(inputName);
        expect(inputIcon, `Recipe input "${inputName}" on ${recipe.id} fell back`).not.toBe(
          FALLBACK_ITEM_ICON
        );
      }
    }
  });

  test('automation machines keep their model identity in every shared blueprint icon', () => {
    expect(getBlueprintIcon('excavator_01')).not.toBe(getBlueprintIcon('terrain_pad_01'));
    expect(getBlueprintIcon('hauler_01')).not.toBe(getBlueprintIcon('rover_pad_01'));
    expect(getBlueprintIcon('polar_harvester_01')).not.toBe(getBlueprintIcon('water_extractor_01'));
    for (const id of ['excavator_01', 'hauler_01', 'polar_harvester_01']) {
      const spec = ITEM_ICON_SPECS.find((spec) => spec.blueprintIds?.includes(id));
      expect(spec?.source).toMatchObject({
        kind: 'procedural-building',
        preset: BuildRegistry.getById(id)?.proceduralPreset,
      });
    }
  });

  test('kits reuse the same standardized icons as their target blueprints', () => {
    expect(getItemIconById('solar_array_kit')).toBe(getBlueprintIcon('solar_array_01'));
    expect(getItemIconById('wind_turbine_kit')).toBe(getBlueprintIcon('wind_turbine_01'));
    expect(getItemIconById('power_pylon_kit')).toBe(getBlueprintIcon('power_pylon_01'));
    expect(getItemIconById('replicator_kit')).toBe(getBlueprintIcon('replicator_01'));
  });
});
