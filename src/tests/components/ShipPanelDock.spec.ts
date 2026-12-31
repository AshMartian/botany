import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import GameplayActionDock from '@/views/gui/GameplayActionDock.vue';
import { useAppStore } from '@/stores/appStore';
import { useStarshipStore } from '@/stores/starshipStore';
const service = vi.hoisted(() => ({ pilot: vi.fn(), refuel: vi.fn(), watch: vi.fn() }));
vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: () => service }));
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useAppStore().isWorldLoading = false;
  vi.clearAllMocks();
});
afterEach(cleanup);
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
it('keeps nearby ship actions after tool, resource and target controls in the shared dock', async () => {
  const ship = useStarshipStore();
  const view = mountDock();
  expect(view.queryByRole('region', { name: 'Pioneer shuttle' })).toBeNull();
  ship.nearby = true;
  ship.fuel = 0.3;
  await nextTick();
  const panel = view.getByRole('region', { name: 'Pioneer shuttle' });
  const dock = view.getByRole('group', { name: 'Tools and target actions' });
  expect(panel.parentElement).toBe(dock);
  expect([...dock.children]).toEqual([
    view.getByTestId('tools'),
    view.getByTestId('resource'),
    view.getByTestId('target'),
    panel,
  ]);
  await fireEvent.click(view.getByRole('button', { name: 'Board ship' }));
  await fireEvent.click(view.getByRole('button', { name: /Refuel/ }));
  expect(service.pilot).toHaveBeenCalledOnce();
  expect(service.refuel).toHaveBeenCalledOnce();
  ship.fuel = 1;
  await nextTick();
  const refuel = view.getByRole('button', { name: /Refuel/ }) as HTMLButtonElement;
  expect(refuel).toBeDisabled();
  refuel.click();
  expect(service.refuel).toHaveBeenCalledOnce();
});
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
  expect(view.queryByRole('button', { name: 'Return to robot' })).toBeNull();
});
it('keeps map, cinematic and piloting visibility guards after moving into the dock', async () => {
  const ship = useStarshipStore(),
    app = useAppStore();
  ship.nearby = true;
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
