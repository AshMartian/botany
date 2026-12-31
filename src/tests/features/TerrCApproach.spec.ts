import WorldManager from '@/models/terrain/WorldManager';
import { Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
import { drillPose, oreApproachIssue } from '@/models/machines/OreDrill';
import {
  newProduction,
  unitFor,
  type ProductionSite,
  type ProductionNavigation,
} from '@/models/machines/Production';
it('checks the homeward leg of returning ore rather than its abandoned outward leg', () => {
  setActivePinia(createPinia());
  const previous = WorldManager.getGlobalPlayerPosition();
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  const d = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0).find(
    (d) => d.id === 'ore-v1:raster:0:0'
  )!;
  const state = newProduction();
  state.ore = discoverOre(newOreState(), [d]);
  const site: ProductionSite = {
    id: 'C',
    blueprintId: 'excavator_01',
    position: { x: d.center.x - 12, y: 0, z: d.center.z },
  };
  const unit = unitFor(state, 'C');
  unit.oreDepositId = d.id;
  unit.drill = { phase: 'return', travel: 0.75 };
  const pose = drillPose(site, d, unit)!;
  const nav: ProductionNavigation = {
    engineOrigin: { x: 0, z: 0 },
    ground: {
      sample: () => 0,
      obstacles: [{ id: 'ahead', x: pose.base.x + 1.5, z: pose.base.z, radius: 0.1 }],
    },
  };
  expect(oreApproachIssue(site, state, unit, nav, new Map())).toBe('');
  nav.ground.obstacles = [{ id: 'behind', x: pose.base.x - 1.5, z: pose.base.z, radius: 0.1 }];
  expect(oreApproachIssue(site, state, unit, nav, new Map())).toContain('Home return blocked');
  WorldManager.setGlobalPlayerPosition(previous);
});
