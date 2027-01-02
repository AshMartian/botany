import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { defineComponent, h, nextTick, reactive, ref } from 'vue';
import WorkArm from '@/views/gui/WorkArm.vue';

const shared = vi.hoisted(() => ({
  stores: {} as Record<string, any>,
  operator: undefined as any,
  ready: {} as Record<string, boolean>,
  handles: [] as any[],
}));
vi.mock('@/stores/buildingStore', () => ({ useBuildingStore: () => shared.stores.buildings }));
vi.mock('@/stores/machineStore', () => ({ useMachineStore: () => shared.stores.machines }));
vi.mock('@/stores/productionStore', () => ({ useProductionStore: () => shared.stores.production }));
vi.mock('@/stores/colonyStore', () => ({ useColonyStore: () => shared.stores.colony }));
vi.mock('@/models/terrain/WorldManager', () => ({
  default: { getSpatialOrigin: () => ({ x: 0, z: 0 }) },
}));
vi.mock('@/models/machines/TerrCLocal', () => ({ terrCWorkSite: (site: unknown) => site }));
vi.mock('@/services/ExcavationRoots', () => ({
  excavationSitePoint: () => ({ x: 0, y: 0, z: 0 }),
}));
vi.mock('@/models/machines/Production', () => ({
  stockSize: (stock: Record<string, number>) => Object.values(stock).reduce((a, b) => a + b, 0),
  bufferCapacity: () => 20,
}));
vi.mock('@/models/machines/QuarrySurvey', () => ({ quarryReserve: () => ({ left: 20 }) }));
vi.mock('@/models/machines/ServiceJobs', () => ({ conditionFactor: () => 1 }));
vi.mock('@/models/building/FoundationFootprint', () => ({ rotationYaw: () => 0 }));
vi.mock('@/models/machines/ExcavatorDrive', async () => {
  const { shallowRef } = await import('vue');
  return { pilotedExcavator: shallowRef(), compassHeading: () => 180 };
});
vi.mock('@/models/machines/ToolControl', async () => {
  const { shallowRef } = await import('vue');
  shared.operator = shallowRef();
  return {
    operator: shared.operator,
    toolTarget: () => ({ center: { x: 0, y: -0.4, z: 5 }, radius: 1.25 }),
  };
});
vi.mock('@/views/gui/useDialogFocus', () => ({ useDialogFocus: () => vi.fn() }));
vi.mock('@/views/gui/WorldBuildIcon.vue', () => ({ default: { render: () => null } }));
vi.mock('@/services/WorkArm', async () => {
  const { shallowReactive } = await import('vue');
  shared.ready = shallowReactive(shared.ready);
  return {
    workArmReady: shared.ready,
    mountWorkArm: vi.fn(() => {
      const handle = Object.assign(vi.fn(), {
        compact: false,
        requestPark: vi.fn(),
        isParked: vi.fn(),
        detach: vi.fn(),
      });
      handle.isParked.mockImplementation(() => handle.compact);
      handle.detach.mockImplementation(() => {
        // Actor lifetime is owned by the service, independently of the Vue view.
      });
      shared.handles.push(handle);
      shared.ready.C = true;
      return handle;
    }),
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  shared.handles.length = 0;
  shared.operator.value = undefined;
  shared.ready.C = true;
  const env = reactive({ powered: true });
  const unit = reactive({
    condition: 100,
    progress: 3,
    stock: { Regolith: 1 },
    oreDepositId: undefined as string | undefined,
    terrC: { phase: 'working', hopper: { Regolith: 2 } },
  });
  const production = reactive({
    ready: true,
    message: 'Save failed',
    data: { units: { C: unit } },
    transact: vi.fn(),
  });
  production.transact.mockImplementation(async (change: (input: unknown) => unknown) => {
    change({ production: production.data });
    return true;
  });
  shared.stores = {
    env,
    unit,
    production,
    buildings: reactive({
      worldBuild: true,
      placedBuildings: [
        {
          id: 'C',
          blueprintId: 'excavator_01',
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
        },
      ],
    }),
    machines: {
      isMachineEnabled: () => env.powered,
      isMachinePowered: () => env.powered,
      powerDispatch: { siteEfficiency: new Map([['C', 1]]) },
      powerGridStats: { efficiency: 1 },
    },
    colony: reactive({ data: { clock: 0 } }),
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

// A small real parent represents Drive's single exit/mode intent. The child
// decides when the physical actor is safe; no renderer behavior is simulated.
async function parent() {
  const feedback: string[] = [];
  const Host = defineComponent({
    setup() {
      const arm = ref<{ park: () => Promise<boolean> }>();
      const showing = ref(true),
        location = ref('Dig view');
      return () =>
        h('div', [
          h('p', { 'data-testid': 'location' }, location.value),
          h(
            'button',
            {
              onClick: () => {
                void arm.value?.park().then((done) => {
                  if (done) {
                    showing.value = false;
                    location.value = 'Drive view';
                  }
                });
              },
            },
            'Exit Dig'
          ),
          showing.value
            ? h(WorkArm, {
                id: 'C',
                embedded: true,
                ref: arm,
                onFeedback: (text: string) => feedback.push(text),
              })
            : null,
        ]);
    },
  });
  const view = render(Host);
  await nextTick();
  return { ...view, feedback };
}
const pendingShot = () => {
  shared.operator.value = {
    id: 'C',
    tool: 'bucket',
    shot: { tool: 'bucket', heading: 180, reach: 5, pitch: 30 },
  };
};
const settle = async (ms = 60) => {
  await vi.advanceTimersByTimeAsync(ms);
  await nextTick();
};

describe('Terr-C Dig exit intent through WorkArm.vue', () => {
  it('retains one exit request through stroke completion and physical parking without another click', async () => {
    const view = await parent();
    const handle = shared.handles[0];
    pendingShot();
    await nextTick();
    await fireEvent.click(view.getByRole('button', { name: 'Exit Dig' }));
    expect(view.getByTestId('location').textContent).toBe('Dig view');
    expect(view.feedback).toContain('Finishing cut before securing attachment…');
    expect(handle.requestPark).not.toHaveBeenCalled();
    shared.operator.value = {
      id: 'C',
      tool: 'bucket',
      result: { status: 'Saved cut', receipt: { id: 'cut-1', volume: 0.7 } },
    };
    await settle();
    expect(handle.requestPark).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('location').textContent).toBe('Dig view');
    handle.compact = true;
    await settle();
    expect(view.getByTestId('location').textContent).toBe('Drive view');
    expect(shared.stores.production.transact).not.toHaveBeenCalled();
  });
  it('cancels only unfinished progress on power loss and leaves accepted material with the detached actor', async () => {
    const view = await parent();
    const handle = shared.handles[0];
    pendingShot();
    shared.stores.env.powered = false;
    await nextTick();
    const custody = JSON.stringify({
      stock: shared.stores.unit.stock,
      hopper: shared.stores.unit.terrC.hopper,
    });
    await fireEvent.click(view.getByRole('button', { name: 'Exit Dig' }));
    await settle();
    expect(view.getByTestId('location').textContent).toBe('Drive view');
    expect(shared.stores.production.transact).toHaveBeenCalledTimes(1);
    expect(shared.stores.production.transact.mock.calls[0][1]).toBe(true);
    expect(shared.stores.unit.progress).toBe(0);
    expect(
      JSON.stringify({ stock: shared.stores.unit.stock, hopper: shared.stores.unit.terrC.hopper })
    ).toBe(custody);
    expect(handle.requestPark).toHaveBeenCalledTimes(1);
    expect(handle.detach).toHaveBeenCalledTimes(1);
    expect(handle.compact).toBe(false);
  });
  it('invalidates the previous hardware acknowledgement immediately on tool selection', async () => {
    const view = await parent();
    expect(view.getByTestId('arm-fire').hasAttribute('disabled')).toBe(false);
    await fireEvent.click(view.getByTestId('arm-bore'));
    expect(shared.ready.C).toBe(false);
    expect(view.getByTestId('arm-fire').hasAttribute('disabled')).toBe(true);
    await fireEvent.click(view.getByTestId('arm-fire'));
    expect(shared.operator.value.tool).toBe('bore');
    expect(shared.operator.value.shot).toBeUndefined();
    expect(shared.stores.production.transact).not.toHaveBeenCalled();
  });
  it('keeps the selected sector and attachment settings when Dig remounts after a haul', async () => {
    const view = await parent();
    await fireEvent.update(view.getByTestId('arm-heading'), '315');
    await fireEvent.click(view.getByTestId('arm-bore'));
    await fireEvent.update(view.getByLabelText(/Down angle/), '42');
    shared.handles[0].compact = true;
    shared.stores.unit.terrC.phase = 'return';
    await nextTick();
    shared.stores.unit.terrC.phase = 'working';
    await nextTick();
    expect(shared.handles).toHaveLength(2);
    expect((view.getByTestId('arm-heading') as HTMLInputElement).value).toBe('315');
    expect((view.getByLabelText(/Down angle/) as HTMLInputElement).value).toBe('42');
    expect(view.getByTestId('arm-bore').getAttribute('aria-pressed')).toBe('true');
    expect(shared.operator.value.tool).toBe('bore');
  });
  it('does not let an older exit wait close or park a watcher-replaced vein handle', async () => {
    const view = await parent();
    const first = shared.handles[0];
    pendingShot();
    await nextTick();
    await fireEvent.click(view.getByRole('button', { name: 'Exit Dig' }));
    shared.operator.value = { id: 'C', tool: 'bucket', result: { status: 'Saved cut' } };
    first.compact = true; // The old actor completed its physical stow before the watcher remount.
    shared.stores.unit.oreDepositId = 'new-vein';
    await nextTick();
    expect(shared.handles).toHaveLength(2);
    const replacement = shared.handles[1];
    await settle(120);
    expect(view.getByTestId('location').textContent).toBe('Dig view');
    expect(view.getByText('Ore drill · follows collection target')).toBeTruthy();
    expect(first.requestPark).not.toHaveBeenCalled();
    expect(replacement).not.toHaveBeenCalled();
    expect(replacement.requestPark).not.toHaveBeenCalled();
    expect(replacement.detach).not.toHaveBeenCalled();
    expect(shared.operator.value.tool).toBe('vein');
  });
});
