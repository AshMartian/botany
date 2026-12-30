import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Mesh, NullEngine, PickingInfo, Scene, Vector3, VertexData } from '@babylonjs/core';
import collector from '@/services/RegolithCollector';
import * as motion from '@/models/common/character/ToolMotion';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import WorldManager from '@/models/terrain/WorldManager';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useTerrainStore } from '@/stores/terrainStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { newExcavation } from '@/models/terrain/ExcavationState';
import { newOreState, candidatesNear } from '@/models/terrain/UndergroundOre';
import { createCraftedItem } from '@/models/building/CraftingRecipe';

let pinia: ReturnType<typeof createPinia>;
let pendingTerrainWrites: Promise<void>[] = [];
let engine: NullEngine,
  scene: Scene,
  mesh: Mesh,
  player: string,
  time = 10_000_000;
const spacing = 128 / 127,
  center = 64 * spacing;
const index = (x: number, z: number) => (z * 128 + x) * 3 + 1;
function grid(cx = 0) {
  const mesh = new Mesh(`terrain_chunk_${cx}_0`, scene),
    data = new VertexData();
  data.positions = [];
  data.indices = [];
  for (let z = 0; z < 128; z++)
    for (let x = 0; x < 128; x++) {
      data.positions.push(x * spacing, 10, z * spacing);
      if (x < 127 && z < 127) {
        const i = z * 128 + x;
        data.indices.push(i, i + 128, i + 1, i + 1, i + 128, i + 129);
      }
    }
  data.normals = [];
  VertexData.ComputeNormals(data.positions, data.indices, data.normals);
  data.applyToMesh(mesh, true);
  mesh.position.x = cx * 128;
  mesh.metadata = { isTerrainChunk: true };
  return mesh;
}
function hit(x = center, target = mesh) {
  const result = new PickingInfo();
  result.pickedMesh = target;
  result.pickedPoint = new Vector3(x, 10, center);
  return result;
}
const height = () => mesh.getVerticesData('position')![index(64, 64)];
const quantity = () => useInventoryStore().getItemById('regolith')?.quantity ?? 0;
beforeEach(async () => {
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
  pendingTerrainWrites = [];
  const terrain = useTerrainStore(pinia),
    update = terrain.updateVerticesBatch.bind(terrain);
  vi.spyOn(terrain, 'updateVerticesBatch').mockImplementation((...args) => {
    const write = update(...args);
    pendingTerrainWrites.push(write);
    return write;
  });
  time += 100_000;
  vi.spyOn(Date, 'now').mockImplementation(() => time);
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  // Engineering mesh fixtures below use legacy raster metric addresses.
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  mesh = grid();
  TerrainModificationManager.getInstance().setScene(scene);
  player = `scoop-${time}`;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  await useInventoryStore().addItem(player, createCraftedItem('shovel'));
  await useInventoryStore().equipItem(player, useInventoryStore().getItemById('shovel')!.stackId);
  const db = await openDB('game-terrain', 1, {
    upgrade(db) {
      db.createObjectStore('terrain-chunks');
    },
  });
  await db.clear('terrain-chunks');
  db.close();
  setActivePinia(pinia);
});
afterEach(async () => {
  TerrainModificationManager.getInstance().flush();
  await Promise.all(pendingTerrainWrites);
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});

it('collects a real native scoop with empty hands and retains non-digging tool restrictions', async () => {
  const pack = useInventoryStore();
  pack.activeHotbarSlot = -1;
  const xpBefore = useColonyStore().data.xp;
  expect(collector.canInteract(hit())).toBe(true);
  await collector.onInteract(hit());
  expect(height()).toBeCloseTo(9.62);
  expect(quantity()).toBe(1);
  expect(useColonyStore().data.xp).toBe(xpBefore + 1);
  await pack.addItem(player, createCraftedItem('scanner'));
  await pack.equipItem(player, pack.getItemById('scanner')!.stackId);
  time += 2000;
  expect(collector.canInteract(hit())).toBe(false);
  await collector.onInteract(hit());
  expect(quantity()).toBe(1);
  expect(useColonyStore().data.xp).toBe(xpBefore + 1);
});

it('provides compact signed item captions for digging and an unaffordable raise without changing its quote', async () => {
  const pack = useInventoryStore();
  await pack.addItem(player, createCraftedItem('shovel'));
  const shovel = pack.getItemById('shovel');
  if (!shovel) throw Error('Expected owned shovel');
  await pack.moveItem(player, shovel.stackId, { type: 'hotbar', index: 0 });
  pack.activeHotbarSlot = 0;
  const dig = collector.getActions(hit())[0];
  expect(dig).toMatchObject({ resourceItemId: 'regolith' });
  expect(dig.displayText).toBe('Dig');
  expect(dig.resourceDelta).toBeGreaterThan(0);
  expect(dig.text).toContain('regolith');
  pack.shovelMode = 'Raise';
  const raise = collector.getActions(hit())[0];
  expect(raise.displayText).toBe('Need');
  expect(raise.resourceDelta).toBeLessThan(0);
  expect(raise.resourceItemId).toBe('regolith');
  expect(quantity()).toBe(0);
  expect(height()).toBe(10);
});

it('removes actual native ground with an owned shovel, and concurrent clicks cannot award an uncut extra item', async () => {
  const xpBefore = useColonyStore().data.xp;
  await Promise.all([collector.onInteract(hit()), collector.onInteract(hit())]);
  expect(height()).toBeCloseTo(9.62);
  expect(quantity()).toBe(1);
  expect(useColonyStore().data.xp).toBe(xpBefore + 1);
  time += 1100;
  await collector.onInteract(hit());
  expect(height()).toBeCloseTo(9.24);
  expect(quantity()).toBe(2);
});

it('persists the collected depression and exact inventory through fresh terrain/inventory stores', async () => {
  await collector.onInteract(hit());
  expect(height()).toBeLessThan(10);
  const db = await openDB('game-terrain', 1);
  await vi.waitFor(async () => {
    const saved = await db.get('terrain-chunks', WorldManager.persistenceKey('0_0'));
    expect(saved?.vertexData.find((v: any) => v.x === 64 && v.y === 64)?.height).toBeCloseTo(
      height()
    );
  });
  db.close();
  const expected = height();
  await Promise.all(pendingTerrainWrites);
  pinia = createPinia();
  setActivePinia(pinia);
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const restored = await useTerrainStore().loadPersistedChunk(WorldManager.persistenceKey('0_0'));
  expect(restored?.vertexData.find((v) => v.x === 64 && v.y === 64)?.height).toBeCloseTo(expected);
  expect(quantity()).toBe(1);
});

it('changes both copies of a native chunk seam for exactly one collected item', async () => {
  const neighbor = grid(1);
  await collector.onInteract(hit(128));
  expect(mesh.getVerticesData('position')![index(127, 64)]).toBeCloseTo(9.62);
  expect(neighbor.getVerticesData('position')![index(0, 64)]).toBeCloseTo(9.62);
  expect(quantity()).toBe(1);
});

it('leaves ground, inventory and XP unchanged when the pack is full', async () => {
  const pack = useInventoryStore();
  pack.maxInventorySize = 1;
  await pack.addItem(player, createCraftedItem('shovel'));
  const xpBefore = useColonyStore().data.xp;
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  expect(useColonyStore().data.xp).toBe(xpBefore);
});

it('does not grant free material from a protected foundation, unloaded target or saved volume', async () => {
  useBuildingStore().placedBuildings.push({
    id: 'foundation',
    blueprintId: 'water_tank_01',
    position: { x: center, y: 10, z: center },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  });
  expect(collector.getActions(hit())[0]).toMatchObject({
    text: 'Foundation nearby',
    detail: 'Aim away from the structure.',
    disabled: true,
  });
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  useBuildingStore().placedBuildings = [];
  const edge = collector.getActions(hit(0.1))[0];
  expect(edge).toMatchObject({ text: 'Ground loading', disabled: true });
  expect(edge.resourceDelta).toBeUndefined();
  mesh.metadata = { volumetricTerrain: true };
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  mesh.metadata = { isTerrainChunk: true };
  mesh.dispose();
  await collector.onInteract(hit());
  expect(quantity()).toBe(0);
});

it('a rejected inventory commit leaves geometry untouched and permits a later retry', async () => {
  const pack = useInventoryStore();
  const report = vi.fn();
  vi.spyOn(pack, 'withExclusiveAccess').mockImplementationOnce(async (_id, operation) =>
    operation(async () => false)
  );
  const xpBefore = useColonyStore().data.xp;
  await collector.onInteract(hit(), 'F', report);
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  expect(useColonyStore().data.xp).toBe(xpBefore);
  expect(report).not.toHaveBeenCalled();
  await collector.onInteract(hit(), 'F', report);
  expect(height()).toBeLessThan(10);
  expect(quantity()).toBe(1);
  expect(report).toHaveBeenCalledExactlyOnceWith([{ itemId: 'regolith', delta: 1 }]);
});

it('reports only the committed Regolith debit after a real Raise quote applies', async () => {
  const pack = useInventoryStore(),
    report = vi.fn();
  await pack.addItem(player, createCraftedItem('shovel'));
  const shovel = pack.getItemById('shovel');
  const material = pack.createItemFromId('regolith', 5);
  if (!shovel || !material) throw Error('Expected owned shovel and fill material');
  await pack.equipItem(player, shovel.stackId);
  await pack.addItem(player, material);
  pack.shovelMode = 'Raise';
  const quote = collector.getActions(hit())[0];
  expect(quote.resourceDelta).toBeLessThan(0);
  const before = quantity();
  await collector.onInteract(hit(), 'F', report);
  expect(quantity()).toBe(before + (quote.resourceDelta ?? 0));
  expect(report).toHaveBeenCalledExactlyOnceWith([
    { itemId: 'regolith', delta: quote.resourceDelta },
  ]);
});

it('refunds a granted scoop if its native quote becomes protected before apply', async () => {
  const pack = useInventoryStore(),
    exclusive = pack.withExclusiveAccess.bind(pack);
  vi.spyOn(pack, 'withExclusiveAccess').mockImplementationOnce((id, operation) =>
    exclusive(id, async (commit) =>
      operation(async (items) => {
        const ok = await commit(items);
        if (ok && items.some((i) => i.id === 'regolith'))
          useBuildingStore().placedBuildings.push({
            id: 'late-foundation',
            blueprintId: 'water_tank_01',
            position: { x: center, y: 10, z: center },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
            placedByPlayerId: player,
          });
        return ok;
      })
    )
  );
  const xpBefore = useColonyStore().data.xp;
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  expect(useColonyStore().data.xp).toBe(xpBefore);
  await Promise.all(pendingTerrainWrites);
  pinia = createPinia();
  setActivePinia(pinia);
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  expect(quantity()).toBe(0);
});

it.each(['shovel', 'pickaxe'] as const)(
  'checks %s reach before promising or attempting a strike',
  async (tool) => {
    const pack = useInventoryStore();
    await pack.addItem(player, createCraftedItem(tool));
    const owned = pack.getItemById(tool);
    if (!owned) throw Error('Missing tool');
    await pack.equipItem(player, owned.stackId);
    const target = hit();
    const reach = vi.spyOn(motion, 'toolReach').mockReturnValue('Move closer');
    const strike = vi.spyOn(motion, 'strike');
    const action = collector.getActions(target)[0];
    expect(action).toMatchObject({ text: 'Move closer', disabled: true });
    expect(action.resourceDelta).toBeUndefined();
    await collector.onInteract(target, 'F');
    expect(reach).toHaveBeenCalledWith(target, tool === 'pickaxe');
    expect(strike).not.toHaveBeenCalled();
    expect(quantity()).toBe(0);
    reach.mockReturnValue('');
    expect(collector.getActions(target)[0].resourceDelta).toBe(1);
  }
);

it.each(['shovel', 'pickaxe'] as const)(
  'an equipped %s physically digs before awarding its single item',
  async (tool) => {
    const pack = useInventoryStore();
    await pack.addItem(player, createCraftedItem(tool));
    await pack.equipItem(player, pack.getItemById(tool)!.stackId);
    await collector.onInteract(hit(), 'F');
    expect(height()).toBeCloseTo(9.62);
    expect(quantity()).toBe(1);
  }
);

it('refunds a shovel stroke when its selected input changes while the inventory commit is pending', async () => {
  const pack = useInventoryStore();
  await pack.addItem(player, createCraftedItem('shovel'));
  const shovel = pack.getItemById('shovel')!;
  await pack.moveItem(player, shovel.stackId, { type: 'hotbar', index: 1 });
  pack.activeHotbarSlot = 1;
  const exclusive = pack.withExclusiveAccess.bind(pack);
  vi.spyOn(pack, 'withExclusiveAccess').mockImplementationOnce((id, operation) =>
    exclusive(id, (commit) =>
      operation(async (items) => {
        const saved = await commit(items);
        if (saved && items.some((i) => i.id === 'regolith')) pack.activeHotbarSlot = -1;
        return saved;
      })
    )
  );
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  expect(pack.loadout.hand).toBeUndefined();
});

it('retains existing cave sources, fractional credit and ore/depletion while refusing their immutable native top', async () => {
  const production = useProductionStore().data;
  const excavation = newExcavation();
  excavation.removedVolume = 23.5;
  excavation.manualRemainder = 0.75;
  excavation.autoRemainder = { '5:5': 1.25 };
  excavation.autoOrdinal = { '5:5': 37 };
  excavation.patches['0:0:64:64'] = {
    key: '0:0:64:64',
    chunkX: 0,
    chunkZ: 0,
    gridX: 64,
    gridZ: 64,
    resolution: 128,
    origin: { x: center, y: -22, z: center },
    width: 8 * spacing,
    depth: 8 * spacing,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(10),
    cuts: [{ id: 'retained-cave', center: { x: center + 4, y: 6, z: center + 4 }, radius: 1.2 }],
  };
  production.excavation = excavation;
  expect(collector.getActions(hit())[0]).toMatchObject({
    text: 'Excavation nearby',
    detail: 'Aim beyond the dig site.',
    disabled: true,
  });
  const ore = (production.ore = newOreState()),
    deposit = candidatesNear({ x: 300, y: 10, z: 300 }, 20, () => 10)[0];
  deposit.spent = 17;
  ore.deposits[deposit.id] = deposit;
  ore.loose[deposit.id] = 0.8;
  ore.delivered.iron_ore = 3;
  production.groundSpent = { 'regolith-v1:5:5': 17 };
  production.groundCapacity = { 'regolith-v1:5:5': 48 };
  const ledger = () =>
    JSON.stringify({
      excavation: production.excavation,
      ore: production.ore,
      spent: production.groundSpent,
      capacity: production.groundCapacity,
    });
  const before = ledger(),
    positions = Array.from(mesh.getVerticesData('position')!);
  await collector.onInteract(hit());
  expect(quantity()).toBe(0);
  expect(Array.from(mesh.getVerticesData('position')!)).toEqual(positions);
  expect(ledger()).toBe(before);
  await collector.onInteract(hit(center - 6 * spacing));
  expect(mesh.getVerticesData('position')![index(58, 64)]).toBeCloseTo(9.62);
  expect(quantity()).toBe(1);
  expect(ledger()).toBe(before);
});

it('rechecks capacity inside the inventory queue so another pickup cannot create a free scoop', async () => {
  const pack = useInventoryStore();
  pack.maxInventorySize = 1;
  const other = planInventoryAddition([], createCraftedItem('shovel'), 1).items;
  const exclusive = pack.withExclusiveAccess.bind(pack);
  vi.spyOn(pack, 'withExclusiveAccess').mockImplementationOnce((id, operation) =>
    exclusive(id, async (commit) => {
      expect(await commit(other)).toBe(true);
      return operation(commit);
    })
  );
  const before = Array.from(mesh.getVerticesData('position')!);
  await collector.onInteract(hit());
  expect(quantity()).toBe(0);
  expect(pack.getItemById('shovel')?.quantity).toBe(1);
  expect(Array.from(mesh.getVerticesData('position')!)).toEqual(before);
});

it('keeps a full-pack bare-hand blocker visible, and collects only after capacity and reach recover', async () => {
  const pack = useInventoryStore();
  pack.activeHotbarSlot = -1;
  pack.maxInventorySize = 0;
  expect(collector.canInteract(hit())).toBe(true);
  expect(collector.getActions(hit())[0]).toMatchObject({ text: 'Inventory full', disabled: true });
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  pack.maxInventorySize = 24;
  vi.spyOn(motion, 'collectionReach').mockReturnValue('Move closer');
  expect(collector.getActions(hit())[0]).toMatchObject({ text: 'Move closer', disabled: true });
  await collector.onInteract(hit());
  expect(height()).toBe(10);
  expect(quantity()).toBe(0);
  vi.mocked(motion.collectionReach).mockReturnValue('');
  await collector.onInteract(hit());
  expect(height()).toBeCloseTo(9.62);
  expect(quantity()).toBe(1);
});

it.each(['contact', 'cancel', 'switch', 'full'] as const)(
  'bare-hand %s keeps one pending physical scoop and one final durable result',
  async (result) => {
    const pack = useInventoryStore();
    pack.activeHotbarSlot = -1;
    let contact!: (ok: boolean) => void;
    const gesture = vi
      .spyOn(motion, 'collectResource')
      .mockImplementation(() => new Promise((resolve) => (contact = resolve)));
    const xpBefore = useColonyStore().data.xp;
    const target = hit();
    const pending = collector.onInteract(target, 'F');
    await Promise.resolve();
    await collector.onInteract(target, 'F');
    expect(gesture).toHaveBeenCalledExactlyOnceWith(target, true);
    expect(height()).toBe(10);
    expect(quantity()).toBe(0);
    if (result === 'switch') {
      const shovel = pack.getItemById('shovel')!;
      await pack.moveItem(player, shovel.stackId, { type: 'hotbar', index: 0 });
      pack.activeHotbarSlot = 0;
    }
    if (result === 'full') pack.maxInventorySize = 0;
    contact(result !== 'cancel');
    await pending;
    const accepted = result === 'contact';
    expect(height()).toBeCloseTo(accepted ? 9.62 : 10);
    expect(quantity()).toBe(accepted ? 1 : 0);
    expect(useColonyStore().data.xp).toBe(xpBefore + (accepted ? 1 : 0));
  }
);
