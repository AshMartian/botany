import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup as cleanupView } from '@testing-library/vue';
import { nextTick } from 'vue';
import GameplayActionDock from '@/views/gui/GameplayActionDock.vue';
import LevelPage from '@/views/LevelPage.vue';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
const service = vi.hoisted(() => ({
  pilot: vi.fn(),
  refuel: vi.fn(),
  watch: vi.fn(),
  cycleCamera: vi.fn(),
  cancelBoarding: vi.fn(),
}));
vi.mock('@/models/Game', () => ({
  default: class {
    init = vi.fn(async () => undefined);
    cleanup = vi.fn();
  },
}));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => service }));
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useAppStore().isWorldLoading = false;
  vi.clearAllMocks();
});
afterEach(cleanupView);
function mountDock() {
  return render(GameplayActionDock, {
    global: {
      stubs: {
        ToolSettingsOverlay: {
          template: '<aside data-testid="tools"><button>Scanner settings</button></aside>',
        },
        ResourceInspection: { template: '<aside data-testid="resource">Ore</aside>' },
        CrosshairTooltip: { template: '<div data-testid="target">Inspect target</div>' },
      },
    },
  });
}
function mountLevel() {
  return render(LevelPage, {
    global: {
      stubs: {
        ...Object.fromEntries(
          Object.keys(LevelPage.components ?? {})
            .filter((name) => name !== 'GameplayActionDock')
            .map((name) => [name, true])
        ),
        ToolSettingsOverlay: { template: '<aside data-testid="tools">Scanner settings</aside>' },
        ResourceInspection: { template: '<aside data-testid="resource">Ore</aside>' },
        CrosshairTooltip: {
          inheritAttrs: false,
          template:
            '<Teleport to="body"><aside data-testid="floating-target">Machine reading</aside></Teleport><div data-testid="target">Inspect target</div>',
        },
      },
    },
  });
}
it('keeps the actual watch actions outside the hidden inert game HUD and restores ordinary tools on return', async () => {
  const ship = useStarshipStore();
  Object.assign(ship, {
    busy: true,
    watching: true,
    cameraAvailable: true,
    landingTarget: { x: 1, y: 2, z: 3 },
  });
  useBuildingStore().placementError = 'Save failed';
  const view = mountLevel();
  await nextTick();
  const hud = view.container.querySelector('.game-hud');
  if (!hud) throw new Error('Missing game HUD');
  expect(hud).not.toBeVisible();
  expect(hud).toHaveAttribute('inert');
  const panel = view.getByRole('region', { name: 'Pioneer shuttle' });
  expect(panel).toBeVisible();
  expect(panel.closest('.game-hud')).toBeNull();
  const tools = view.getByTestId('tools'),
    resource = view.getByTestId('resource');
  expect(tools).not.toBeVisible();
  expect(resource).not.toBeVisible();
  expect(view.queryByTestId('target')).toBeNull();
  expect(view.queryByTestId('floating-target')).toBeNull();
  expect(view.queryByText('Save failed')).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Camera: Chase' }));
  expect(service.cycleCamera).toHaveBeenCalledOnce();
  service.watch.mockImplementationOnce(() => {
    ship.watching = false;
  });
  await fireEvent.click(view.getByRole('button', { name: 'Return to robot' }));
  expect(service.watch).toHaveBeenCalledOnce();
  expect(hud).toBeVisible();
  expect(hud).not.toHaveAttribute('inert');
  expect(view.getByTestId('tools')).toBeVisible();
  expect(view.getByTestId('tools')).toBe(tools);
  expect(view.getByTestId('resource')).toBeVisible();
  expect(view.getByTestId('resource')).toBe(resource);
  expect(view.getByTestId('target')).toBeVisible();
  expect(view.getByTestId('floating-target')).toBeVisible();
  expect(view.getByText('Save failed')).toBeVisible();
  expect(view.getAllByRole('group', { name: 'Tools and target actions' })).toHaveLength(1);
});
it('retains the page loading, inspection, journal and cinematic guards around the single dock', async () => {
  const ship = useStarshipStore(),
    app = useAppStore(),
    machines = useMachineStore(),
    guidance = useGuidanceStore();
  ship.nearby = true;
  const view = mountLevel();
  const dock = () => view.queryByRole('group', { name: 'Tools and target actions' });
  expect(dock()).toBeVisible();
  for (const [store, key, active, inactive] of [
    [app, 'isWorldLoading', true, false],
    [machines, 'workshop', { yaw: 0, pitch: 0, zoom: 1 }, null],
    [guidance, 'journalOpen', true, false],
    [ship, 'cinematic', true, false],
    [ship, 'piloting', true, false],
  ] as const) {
    Object.assign(store, { [key]: active });
    await nextTick();
    expect(dock()).toBeNull();
    Object.assign(store, { [key]: inactive });
    await nextTick();
    expect(dock()).toBeVisible();
  }
});
it('keeps parked boarding and refuelling in the aimed target instead of a duplicate proximity panel', async () => {
  const ship = useStarshipStore();
  const view = mountDock();
  ship.nearby = true;
  ship.fuel = 0.3;
  await nextTick();
  expect(view.queryByRole('region', { name: 'Pioneer shuttle' })).toBeNull();
  expect(view.getByTestId('tools')).toBeVisible();
  expect(view.getByTestId('resource')).toBeVisible();
  expect(view.getByTestId('target')).toBeVisible();
  expect(view.queryByRole('button', { name: 'Board ship' })).toBeNull();
  expect(view.queryByRole('button', { name: /Refuel/ })).toBeNull();
});

it.each(['boarding', 'disembarking'] as const)(
  'keeps the %s transfer outside the inert HUD and restores tools afterward',
  async (phase) => {
    const ship = useStarshipStore();
    Object.assign(ship, {
      busy: true,
      [phase]: true,
      status: phase === 'boarding' ? 'Boarding Pioneer' : 'Leaving Pioneer',
    });
    const view = mountLevel();
    await nextTick();
    const hud = view.container.querySelector('.game-hud');
    expect(hud).not.toBeVisible();
    expect(hud).toHaveAttribute('inert');
    const panel = view.getByRole('region', { name: 'Pioneer shuttle' });
    expect(panel).toBeVisible();
    expect(panel.closest('.game-hud')).toBeNull();
    expect(view.getByTestId('tools')).not.toBeVisible();
    expect(view.queryByTestId('target')).toBeNull();
    if (phase === 'boarding') {
      service.cancelBoarding.mockImplementationOnce(() => {
        ship.boarding = false;
        ship.busy = false;
      });
      await fireEvent.click(view.getByRole('button', { name: 'Cancel boarding' }));
      expect(service.cancelBoarding).toHaveBeenCalledOnce();
    } else {
      ship.disembarking = false;
      ship.busy = false;
    }
    await nextTick();
    expect(hud).toBeVisible();
    expect(view.getByTestId('tools')).toBeVisible();
    expect(view.getByTestId('target')).toBeVisible();
  }
);
it('retains busy watch controls, state and errors without allowing boarding or refuelling', async () => {
  const ship = useStarshipStore();
  Object.assign(ship, {
    busy: true,
    nearby: false,
    status: 'Landing',
    landingTarget: { x: 1, y: 2, z: 3 },
    error: 'Landing zone obstructed',
  });
  const view = mountDock();
  expect(view.getByRole('region', { name: 'Pioneer shuttle' })).toHaveTextContent('Landing');
  expect(view.getByRole('alert')).toHaveTextContent('Landing zone obstructed');
  expect(view.queryByRole('button', { name: 'Board ship' })).toBeNull();
  expect(view.queryByRole('button', { name: /Refuel/ })).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Watch ship' }));
  expect(service.watch).toHaveBeenCalledOnce();
  ship.watching = true;
  await nextTick();
  expect(view.getByRole('button', { name: 'Return to robot' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  ship.landingTarget = null;
  await nextTick();
  expect(view.getByRole('button', { name: 'Return to robot' })).toBeVisible();
  ship.watching = false;
  await nextTick();
  expect(view.queryByRole('button', { name: 'Return to robot' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Watch ship' })).toBeNull();
});
it('keeps map, cinematic and piloting visibility guards after moving into the dock', async () => {
  const ship = useStarshipStore(),
    app = useAppStore();
  Object.assign(ship, { nearby: true, busy: true, landingTarget: { x: 1, y: 2, z: 3 } });
  const view = mountDock();
  for (const flag of ['cinematic', 'piloting'] as const) {
    ship[flag] = true;
    await nextTick();
    expect(view.queryByRole('region', { name: 'Pioneer shuttle' })).toBeNull();
    ship[flag] = false;
  }
  app.mapOpen = true;
  await nextTick();
  expect(view.queryByRole('region', { name: 'Pioneer shuttle' })).toBeNull();
  app.mapOpen = false;
  await nextTick();
  expect(view.getByRole('region', { name: 'Pioneer shuttle' })).toBeVisible();
  expect(service.pilot).not.toHaveBeenCalled();
  expect(service.refuel).not.toHaveBeenCalled();
});
