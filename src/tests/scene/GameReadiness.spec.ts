import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { nextTick, watch } from 'vue';
import Game from '@/models/Game';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { stopArrivalSequence } from '@/services/ArrivalSequence';
import { freshStorage } from '../persistence/gameStorage';

// Keep Game.init, initializeGameComponents and startArrivalSequence real. Stand in
// for rendering and world systems so we can control the ship readiness boundary.
const ship = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock('@/services/PersonalStarship', () => ({ startPersonalStarship: ship.start }));
vi.mock('@/services/ArrivalCinematic', () => ({ playArrivalCinematic: vi.fn() }));
vi.mock('@babylonjs/core', async (load) => {
  const core = await load<typeof import('@babylonjs/core')>();
  return { ...core, Engine: core.NullEngine };
});
vi.mock('@/models/scene/Scene', () => ({
  default: class {
    babylonScene = {
      getPhysicsEngine: () => true,
      getEngine: vi.fn(),
      executeWhenReady: (ready: () => void) => ready(),
      registerBeforeRender: vi.fn(),
      getMeshByName: vi.fn(),
      dispose: vi.fn(),
    };
    setEnvironment = vi.fn();
    load(run: () => Promise<void>) {
      vi.stubGlobal('scene', this.babylonScene);
      return run();
    }
  },
}));
vi.mock('@/models/scene/Canvas', () => ({ default: { setCanvas: vi.fn() } }));
vi.mock('@/models/sounds/Audio', () => ({ default: class {} }));
vi.mock('@/models/playerSelf/Player', () => ({
  default: { init: (ready: () => void) => ready() },
}));
vi.mock('@/models/scene/TagsExtansion', () => ({ default: vi.fn() }));
vi.mock('@/models/mehanics/Collisions', () => ({ default: class {} }));
vi.mock('@/models/scene/DevMode', () => ({ default: class {} }));
vi.mock('@/models/scene/BlendModes', () => ({ default: { init: vi.fn() } }));
vi.mock('@/models/scene/Materials', () => ({ default: { addCustomMaterial: vi.fn() } }));
vi.mock('@/models/scene/OutLiner', () => ({ default: { init: vi.fn() } }));
vi.mock('@/models/mehanics/Doors', () => ({ default: class {} }));
vi.mock('@/models/scene/Prefabs', () => ({ default: { initialize: vi.fn() } }));
vi.mock('@/models/terrain/MiniMap', () => ({
  default: class {
    hide = vi.fn();
  },
}));
vi.mock('@/models/terrain/GlobalMap', () => ({
  default: class {
    dispose = vi.fn();
  },
}));
vi.mock('@/services/BuildingPlacementService', () => ({
  default: class {
    dispose = vi.fn();
  },
}));
vi.mock('@/services/TerrainInitService', () => ({ default: { init: vi.fn() } }));
vi.mock('@/services/PlayerInitService', () => ({
  default: { spawnPlayerAndSetupShadows: vi.fn() },
}));
vi.mock('@/services/CrosshairInitService', () => ({ default: { init: vi.fn() } }));
vi.mock('@/services/IrrigationService', () => ({ startIrrigation: vi.fn() }));
vi.mock('@/services/LandingService', () => ({ startLandings: vi.fn() }));
vi.mock('@/services/DistrictTransit', () => ({ startDistrictTransit: vi.fn() }));
vi.mock('@/services/RoadWorks', () => ({ startRoads: vi.fn() }));
vi.mock('@/services/CrewService', () => ({ startCrew: vi.fn() }));
vi.mock('@/services/BorerView', () => ({ startBorerView: vi.fn() }));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

freshStorage();
it.each(['success', 'rejected', 'disposed', 'superseded'])(
  'keeps the HUD gated through ship readiness (%s)',
  async (outcome) => {
    setActivePinia(createPinia());
    const game = new Game();
    const app = useAppStore();
    const state = useStarshipStore();
    const entered = deferred();
    // A rejected readiness promise is distinct from a handled landing decline.
    const receipt = deferred();
    let current = true;
    ship.start.mockImplementationOnce(() => {
      entered.resolve();
      return { ready: receipt.promise, current: () => current };
    });
    const ready = () => app.isPlayerSpawned && !app.isWorldLoading;
    const frames: boolean[] = [];
    const stop = watch(ready, (value) => {
      if (value) frames.push(state.cinematic);
    });
    const init = game.init();
    try {
      await Promise.race([entered.promise, init]);
      await nextTick();
      expect(app.isPlayerSpawned).toBe(false);
      expect(app.isWorldLoading).toBe(true);
      expect(state.cinematic).toBe(false);
      if (outcome === 'rejected') {
        receipt.reject(Error('Ship initialization failed'));
        await expect(init).rejects.toThrow('Ship initialization failed');
      } else {
        if (outcome === 'disposed') game.cleanup();
        if (outcome === 'superseded') current = false;
        receipt.resolve();
        if (outcome === 'success') {
          await vi.waitFor(() => expect(state.selectingLanding).toBe(true));
          expect(ready()).toBe(true);
          expect(frames).toEqual([true]);
          stopArrivalSequence();
          await init;
          expect(state.cinematic).toBe(false);
          return;
        }
        await init;
      }
      expect(app.isPlayerSpawned).toBe(false);
      expect(app.isWorldLoading).toBe(true);
      expect(state.cinematic).toBe(false);
      expect(frames).toEqual([]);
    } finally {
      stop();
      game.cleanup();
      receipt.resolve();
      await init.catch(() => undefined);
    }
  }
);
