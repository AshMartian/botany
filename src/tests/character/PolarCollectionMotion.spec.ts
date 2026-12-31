import { afterEach, expect, it, vi } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { collectionRig } from '../helpers/CollectionRig';
afterEach(() => vi.restoreAllMocks());
it.each(['north', 'south'] as const)(
  'uses metric motion through the %s pole and cancels actual movement or rebasing',
  async (chart) => {
    const old = WorldManager.getGlobalPlayerPosition(),
      oldChart = WorldManager.terrainChart;
    try {
      for (const kind of ['east', 'pole', 'travel', 'rebase'] as const) {
        WorldManager.setGlobalPlayerPosition(
          new Vector3(0, 0, chart === 'north' ? 0.01 : 9215.99),
          chart
        );
        let clock = 1;
        vi.spyOn(performance, 'now').mockImplementation(() => clock);
        const rig = await collectionRig();
        try {
          const result = rig.request(true);
          for (let ms = 0; ms < 750; ms += 1000 / 60) {
            clock = 1 + ms;
            rig.reset();
            if (ms >= 100) {
              if (kind === 'east') rig.root.position.x += 0.02;
              if (kind === 'pole') rig.root.position.z += chart === 'north' ? -0.02 : 0.02;
              if (kind === 'travel') rig.root.position.x += 0.4;
              if (kind === 'rebase' && ms < 120)
                WorldManager.setGlobalPlayerPosition(
                  new Vector3(0, 0, chart === 'north' ? 1 : 9215),
                  chart
                );
            }
            rig.motion();
            rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
          }
          expect(await result, kind).toBe(kind === 'east' || kind === 'pole');
        } finally {
          rig.dispose();
        }
      }
    } finally {
      WorldManager.setGlobalPlayerPosition(old, oldChart);
    }
  }
);
