import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { buildingConnections, inspectorCapabilities } from '@/models/machines/BuildingCapabilities';
const site = (id: string, blueprintId = 'replicator_01') => ({
  id,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'inspector-player',
});
beforeEach(() => setActivePinia(createPinia()));
it('retains drafts across hosts and isolates different sites and players without touching saved buildings', () => {
  const ui = useBuildingInspectorStore(),
    b = useBuildingStore(),
    p = usePlayerStore();
  b.placedBuildings = [site('a'), site('b')];
  const saved = JSON.stringify(b.placedBuildings);
  p.selfPlayerId = 'first';
  ui.activate('a', 'inventory');
  Object.assign(ui.session('a').inventory, { quantity: 100, item: 'iron', source: 'withdraw' });
  ui.session('a').order.batches = 7;
  ui.close();
  ui.activate('a');
  expect(ui.session('a').tab).toBe('inventory');
  expect(ui.session('a').inventory.quantity).toBe(100);
  expect(ui.session('b').inventory.quantity).toBe(1);
  p.selfPlayerId = 'second';
  expect(ui.session('a').order.batches).toBe(1);
  p.selfPlayerId = 'first';
  expect(ui.session('a').order.batches).toBe(7);
  expect(JSON.stringify(b.placedBuildings)).toBe(saved);
});
it('executes actions against the explicit visible site while another console is active', async () => {
  const b = useBuildingStore(),
    m = useMachineStore();
  b.placedBuildings = [site('shown'), site('other')];
  m.openMachine('other', 'replicator_01');
  const before = m.activeBuildingId;
  await m.runMachineAction('toggle-power', 'shown', 'replicator_01');
  expect(m.isMachineEnabled('shown')).toBe(false);
  expect(m.isMachineEnabled('other')).toBe(true);
  expect(m.activeBuildingId).toBe(before);
  await m.runMachineAction('toggle-power', 'missing', 'replicator_01');
  await m.runMachineAction('toggle-power', 'shown', 'solar_array_01');
  expect(m.isMachineEnabled('shown')).toBe(false);
  expect(m.activeBuildingId).toBe(before);
});
it('gives custom SDK actions an explicit site context without switching active consoles', async () => {
  const blueprintId = 'test-inspector-extension',
    action = vi.fn(async (_id, context) => context.buildingId);
  MachineRegistry.register({
    blueprintId,
    title: 'Extension',
    subtitle: 'Explicit test action',
    category: 'utilities',
    ports: [],
    widgets: [],
    onAction: action,
  });
  try {
    const b = useBuildingStore(),
      m = useMachineStore();
    b.placedBuildings = [site('extension', blueprintId), site('other')];
    m.openMachine('other', 'replicator_01');
    expect(await m.runMachineAction('inspect', 'extension', blueprintId)).toBe('extension');
    expect(action.mock.calls[0][1].blueprintId).toBe(blueprintId);
    expect(m.activeBuildingId).toBe('other');
  } finally {
    MachineRegistry.unregister(blueprintId);
  }
});
it('offers physical gas outputs and cargo recovery without invented plant inputs', () => {
  const oxygen = buildingConnections(site('m', 'moxie_01'));
  expect(oxygen.some((p) => p.item === 'oxygen' && p.source)).toBe(true);
  expect(oxygen.some((p) => p.item === 'methane')).toBe(false);
  expect(oxygen.some((p) => p.kind === 'pipe' && !p.source)).toBe(false);
  expect(inspectorCapabilities(site('d', 'hauler_01')).inventory).toBe(true);
  expect(inspectorCapabilities(site('solar', 'solar_array_01')).inventory).toBe(false);
});

it('consumes a walk-up connection return only once and isolates it by site and player', () => {
  const ui = useBuildingInspectorStore(),
    player = usePlayerStore();
  player.selfPlayerId = 'first';
  ui.rememberConnectionSource('a');
  expect(ui.takeConnectionSource('a')).toBe(true);
  expect(ui.takeConnectionSource('a')).toBe(false);
  ui.rememberConnectionSource('a');
  expect(ui.takeConnectionSource('b')).toBe(false);
  ui.rememberConnectionSource('a');
  player.selfPlayerId = 'other';
  expect(ui.takeConnectionSource('a')).toBe(false);
});
