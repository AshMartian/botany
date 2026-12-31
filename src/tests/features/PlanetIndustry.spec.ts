import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { port, quoteLine, type SiteLine } from '@/models/building/SitePlan';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { switchAutopilot } from '@/models/machines/FreightOrders';
import { getMachineDemandKw, MachineRegistry } from '@/models/machines/MachineSDK';
import { AIR_TERMINAL, PLANET_INDUSTRY, TARGET_MET } from '@/models/machines/PlanetIndustry';
import {
  advanceProduction,
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { AIR } from '@/models/scene/Climate';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import WorldStation from '@/views/gui/WorldStation.vue';

const player = 'air-operator';
const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
});
const line = (item: string): SiteLine => ({
  kind: 'belt',
  id: 'feed',
  item,
  from: 'supplier',
  to: 'station',
  reserve: 1,
  paused: false,
  fast: false,
  bends: [],
  progress: 0,
  sections: 2,
});

it.each(PLANET_INDUSTRY)(
  '$name needs a powered physical delivery and retains only paid time on reload',
  (s) => {
    const bp = BuildRegistry.getById(s.id);
    expect(bp?.resourceCost['Exchange Membrane']).toBeGreaterThan(0);
    expect(bp?.powerDrawKw).toBe(s.kw);
    const spec = MachineRegistry.get(s.id);
    if (!spec) throw Error('Missing console for ' + s.name);
    expect(getMachineDemandKw(spec)).toBe(s.kw);
    expect(port('belt', s.id, true)).toBe(false);
    const sites = [site('station', s.id), site('supplier', 'storage_depot_01', 12)];
    expect(quoteLine(line('water'), sites, []).issue).toMatch(/accepts only/);
    expect(quoteLine(line(s.item), sites, []).issue).toBe('');
    let data = newProduction();
    const tick = (power = 1, idle = false) =>
      advanceProduction(
        data,
        sites,
        () => power,
        {},
        undefined,
        undefined,
        1,
        1,
        undefined,
        undefined,
        undefined,
        () => idle
      );
    tick();
    const flow = () =>
      automationFlow({
        sites,
        data,
        circuits: new Map(),
        stored: {},
        disabled: {},
        efficiency: 1,
        level: 1,
      }).machines.get('station');
    expect(flow()?.need).toEqual({ itemId: s.item, quantity: s.quantity });
    expect(data.planetCycles).toBeUndefined();
    unitFor(data, 'supplier').stock[s.item] = 2;
    data.lines = [line(s.item)];
    for (let i = 0; i < 6; i++) tick(0);
    for (let i = 0; i < 6; i++) tick(1, true);
    expect(data.units.supplier.stock[s.item]).toBe(2);
    expect(data.units.station.status).toBe(TARGET_MET);
    for (let i = 0; i < 4; i++) tick();
    expect(data.units.supplier.stock[s.item]).toBe(1);
    expect(data.units.station.stock[s.item]).toBe(0);
    expect(data.planetCycles?.station).toBe(1);
    expect(flow()?.state).toBe('running');
    tick(0.25);
    tick(0);
    tick(1, true);
    data = restoreProduction(JSON.parse(JSON.stringify(data)));
    expect(data.planetCycles?.station).toBe(1.25);
    expect(data.units.station.planetSeconds).toBe(s.seconds - 1.25);
    for (let i = 0; i < s.seconds + 15; i++) tick();
    expect(data.planetCycles?.station).toBe(s.seconds);
    expect(data.units.station.planetSeconds).toBe(0);
    expect(flow()?.state).toBe('blocked');
  }
);

it('autopilot delivers actual press output to the air terminal and stops when pressure is met', () => {
  const sites = [
    site('press', 'replicator_01', -14),
    site('truck', 'hauler_01'),
    site('air', AIR_TERMINAL, 17),
  ];
  const data = newProduction();
  const truck = unitFor(data, 'truck');
  switchAutopilot(truck, true);
  Object.assign(unitFor(data, 'press'), { recipeId: 'craft_wire', batches: 2, stock: { iron: 4 } });
  const surface = { engineOrigin: { x: 0, z: 0 }, ground: { obstacles: [], sample: () => 0 } };
  const tick = (idle: boolean) =>
    advanceProduction(
      data,
      sites,
      () => 1,
      {},
      surface,
      undefined,
      1,
      1,
      undefined,
      undefined,
      undefined,
      () => idle
    );
  for (let i = 0; i < 80; i++) tick(true);
  expect(data.hauled).toBe(0);
  expect(data.units.press.stock.wire).toBe(6);
  let carried = false;
  for (let i = 0; i < 120 && data.hauled === 0; i++) {
    tick(false);
    if (truck.cargo?.itemId === 'wire') carried = true;
  }
  expect(carried).toBe(true);
  expect(data.hauled).toBe(4);
  tick(false);
  expect(data.units.air.stock.wire).toBe(3);
  const work = data.planetCycles?.air;
  expect(work).toBeGreaterThan(0);
  for (let i = 0; i < 90; i++) tick(true);
  expect(data.planetCycles?.air).toBe(work);
  expect(data.units.press.stock.wire).toBe(2);
  expect(data.hauled).toBe(4);
});

it('uses the station controls to spend a saved inventory item, then honours the pressure target', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  const terminal = site('terminal', AIR_TERMINAL);
  useBuildingStore().placedBuildings = [terminal, site('wind', 'wind_turbine_01', 20)];
  const pack = useInventoryStore(),
    production = useProductionStore();
  await pack.initializeInventory(player);
  expect(await production.load()).toBe(true);
  await pack.addItem(player, productionItem('wire'));
  await pack.addItem(player, productionItem('iron'));
  expect(await production.transfer(terminal.id, 'iron', 1, 'deposit')).toBe(false);
  const view = render(WorldStation, { props: { site: terminal } });
  await fireEvent.click(view.getByRole('button', { name: /Feed Wire/ }));
  expect(view.emitted('connect')).toEqual([['belt', false, 'wire']]);
  await fireEvent.click(view.getByRole('button', { name: /Load 1 from pack/ }));
  await waitFor(() => expect(production.data.units.terminal?.stock.wire).toBe(1));
  expect(pack.items.some((i) => i.id === 'wire')).toBe(false);
  expect(pack.items.some((i) => i.id === 'iron')).toBe(true);
  const machines = useMachineStore();
  expect(await machines.toggleMachineEnabled(terminal.id, false)).toBe(true);
  await production.tick();
  expect(production.data.units.terminal.stock.wire).toBe(1);
  expect(await machines.toggleMachineEnabled(terminal.id, true)).toBe(true);
  await production.tick();
  const work = production.data.planetCycles?.terminal;
  expect(work).toBeGreaterThan(0);
  expect(
    await useColonyStore().edit((data) => {
      data.atmosphere.imported = AIR.importTarget;
    })
  ).toBe(true);
  await production.tick();
  production.$reset();
  expect(await production.load()).toBe(true);
  expect(production.data.planetCycles?.terminal).toBe(work);
  expect(production.data.units.terminal.stock.wire).toBe(0);
  expect(production.data.units.terminal.status).toBe(TARGET_MET);
  view.unmount();
});

it('rejects corrupted paid time without replacing a damaged save', () => {
  expect(() => restoreProduction({ ...newProduction(), planetCycles: { terminal: -1 } })).toThrow(
    /ledger/
  );
  const invalid = newProduction();
  unitFor(invalid, 'terminal').planetSeconds = 60;
  expect(() => restoreProduction(invalid)).toThrow(/reserve/);
});


it('honours climate targets while invoking the refinery water callback', () => {
  const data = newProduction();
  const refinery = site('refinery', 'refinery_01');
  const terminal = site('terminal', AIR_TERMINAL);
  const unit = unitFor(data, refinery.id);
  Object.assign(unit, { recipeId: 'refine_iron', batches: 1, stock: { regolith: 15 } });
  unitFor(data, terminal.id).stock.wire = 1;
  let draws = 0;
  for (let i = 0; i < 20; i++)
    advanceProduction(data, [refinery, terminal], () => 1, {}, undefined, undefined, 1, 1, undefined, undefined,
      (site, unit) => {
        expect(site.id).toBe(refinery.id);
        draws++;
        unit.stock.water = 1;
      },
      (id) => id === AIR_TERMINAL
    );
  expect(draws).toBeGreaterThan(0);
  expect(data.completed.refine_iron).toBe(1);
  expect(data.units.terminal.stock.wire).toBe(1);
  expect(data.units.terminal.status).toBe(TARGET_MET);
  expect(data.planetCycles?.terminal).toBeUndefined();
});
