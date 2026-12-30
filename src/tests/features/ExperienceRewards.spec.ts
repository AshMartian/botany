import { describe, expect, it } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { levelProgress } from '@/models/ColonyLevels';
import { questReward } from '@/models/QuestProgress';
import type { QuestObjective } from '@/stores/questStore';
import {
  activityExperience,
  buildingExperience,
  craftExperience,
  excavationExperience,
  lineExperience,
  surveyExperience,
} from '@/models/ExperienceRewards';

describe('experience balance', () => {
  it('differentiates simple materials from difficult equipment and counts paid batches', () => {
    const wire = CraftingRegistry.getById('craft_wire');
    const shovel = CraftingRegistry.getById('craft_shovel');
    const auger = CraftingRegistry.getById('assemble_field_auger');
    expect(craftExperience(wire, 1)).toBe(1);
    expect(craftExperience(wire, 3)).toBe(3);
    expect(craftExperience(shovel, 1)).toBe(2);
    expect(craftExperience(auger, 1)).toBe(5);
    expect(craftExperience(undefined, 1)).toBe(0);
    expect(craftExperience(wire, 0)).toBe(0);
    expect(craftExperience(wire, 101)).toBe(0);
  });
  it('rewards higher-tier construction, costly routes, research and actual underground ore', () => {
    expect(buildingExperience(BuildRegistry.getById('replicator_01'))).toBe(2);
    expect(buildingExperience(BuildRegistry.getById('moxie_01'))).toBe(4);
    expect(buildingExperience(BuildRegistry.getById('residential_tower_01'))).toBe(6);
    expect(
      ['wire', 'pipe', 'belt'].map((kind) => lineExperience(kind as 'wire' | 'pipe' | 'belt'))
    ).toEqual([1, 2, 3]);
    expect(activityExperience.harvestFlower).toBeLessThan(activityExperience.spliceSeeds);
    expect(activityExperience.managePlants).toBe(activityExperience.plantFlower);
    expect(excavationExperience({ regolith: 3, iron_ore: 2, silica_ore: 1 })).toBe(9);
    expect(excavationExperience({ iron_ore: -1, regolith: 0 })).toBe(0);
  });
  it('gives a one-time discovery bonus while repeat scans keep their ordinary work reward', () => {
    expect(surveyExperience('Nearby', true)).toBe(3);
    expect(surveyExperience('Nearby', false)).toBe(1);
    expect(surveyExperience('Directional', true)).toBe(4);
    expect(surveyExperience('Directional', false)).toBe(2);
  });
  it('values a multi-stage late-game project above a basic optional lesson', () => {
    const optional = (id: string) => ({ id, optional: true }) as QuestObjective;
    expect(questReward(optional('utility-refill'))).toBe(5);
    expect(questReward(optional('ore-refining'))).toBe(8);
    expect(questReward(optional('paid-trade'))).toBe(12);
    expect(questReward(optional('borer-kit'))).toBe(20);
  });
  it('keeps the starter path near its existing level-2 transition', () => {
    // Five pickups, a shovel, Terr-B, wire and the four starter quest turn-ins.
    const xp =
      5 +
      craftExperience(CraftingRegistry.getById('craft_shovel'), 1) +
      buildingExperience(BuildRegistry.getById('replicator_01')) +
      craftExperience(CraftingRegistry.getById('craft_wire'), 1) +
      4 * 2;
    expect(xp).toBe(18);
    expect(levelProgress(xp)).toEqual({ level: 2, current: 8, required: 12 });
  });
});
