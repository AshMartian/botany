import { toRaw } from 'vue';
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it } from 'vitest';
import WorldManager from '@/models/terrain/WorldManager';
import { initVolumeKernel } from '@/models/terrain/VolumeKernel';
import { groundDeposit, unitFor } from '@/models/machines/Production';
import { orderFor } from '@/models/machines/QuarryOrders';
import { useBuildingStore } from '@/stores/buildingStore';
import { useTerrainStore } from '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useQuarryStore } from '@/stores/quarryStore';
import { quarryReplacement } from '@/stores/quarryDeployment';
import { ExcavationService } from '@/services/ExcavationService';
import { colonyNavigation } from '@/services/ColonyNavigation';
import { remoteHeight, warmRemoteTerrain } from '@/services/RemoteTerrain';

const player = 'outpost-pilot';
const away = new Vector3(15240, 0, 7712);
const camps = [
  { id: 'west', cx: 9, cz: 12 },
  { id: 'east', cx: 47, cz: 29 },
].map((c) => ({
  ...c,
  x: Math.floor((128 * c.cx + 64) / 12) * 12 + 6,
  z: Math.floor((128 * c.cz + 64) / 12) * 12 + 6,
}));
const load = async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  await useBuildingStore().initializeBuildingStore();
  expect(await useProductionStore().load()).toBe(true);
};
const data = () => useProductionStore().data;
const buildings = () => useBuildingStore().placedBuildings;
const mine = (id: string) => buildings().find((s) => s.id === id)!;
const received = (id: string) => data().units[id + '-depot'].stock.regolith ?? 0;

it('scouts, pays, cuts and reroutes independent colonies with no terrain meshes or player nearby, including a cold reload', async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const original = window.terrainManager,
    origin = WorldManager.getGlobalPlayerPosition();
  try {
    localStorage.clear();
    WorldManager.setGlobalPlayerPosition(away);
    window.terrainManager = undefined;
    await load();
    const inventory = await openDB('game-inventory');
    await inventory.clear('player-inventories');
    await inventory.clear('polar-deposits');
    inventory.close();
    const db = await openDB('game-buildings');
    await db.clear('placed-structures');
    for (const { cx, cz, x, z, id } of camps) {
      // Two saved, gently sloping native patches. The normal detail pass
      // still applies. No substitute pathfinder, terrain sampler or payout.
      const grid = Float32Array.from(
        { length: 128 ** 2 },
        (_, i) => (cx + (i % 128) * 0.015 + Math.floor(i / 128) * 0.009) / 512
      );
      await useTerrainStore().pinTerrainBase(cx + '_' + cz, grid);
      await warmRemoteTerrain(x, z);
      for (const [suffix, blueprintId, dx, dz] of [
        ['', 'excavator_01', 0, 0],
        ['-truck', 'hauler_01', 14, 10],
        ['-depot', 'storage_depot_01', 28, 0],
        ['-power', 'solar_array_01', 16, -22],
        ['-pad', 'rover_pad_01', -12, 16],
      ] as const) {
        const globalPosition = { x: x + dx, y: remoteHeight(x + dx, z + dz)!, z: z + dz };
        const position = { x: x + dx - away.x, y: globalPosition.y, z: z + dz - away.z };
        const site = {
          id: id + suffix,
          blueprintId,
          globalPosition,
          position,
          anchorVersion: 2 as const,
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          placedByPlayerId: player,
        };
        await db.put('placed-structures', site);
        buildings().push(site);
      }
    }
    db.close();
    const production = useProductionStore();
    await production.transact(({ production: p }) => {
      p.quarries = { orders: [], proven: true };
      for (const { id } of camps) {
        const cell = groundDeposit(mine(id), p.groundSpent);
        p.groundSpent[cell.key] = cell.capacity - 2;
        (p.groundCapacity ??= {})[cell.key] = cell.capacity;
        unitFor(p, id + '-depot').stock = { iron: id === 'west' ? 6 : 3, wire: 2, regolith: 2 };
      }
      return '';
    });
    for (const { id } of camps) {
      await production.configureRoute(id + '-truck', id, id + '-depot', 'regolith');
      expect(
        await useQuarryStore().configure(id, [id + '-truck'], 1),
        useQuarryStore().message
      ).toBe(true);
    }
    const excavator = new ExcavationService(scene);
    const tick = () => useProductionStore().tick((p) => colonyNavigation(scene, p, excavator));
    await Promise.resolve();
    for (let i = 0; i < 9; i++) await tick();
    for (const { id } of camps) {
      const o = orderFor(data(), id);
      expect(o?.candidate?.left, JSON.stringify(o)).toBe(360);
      expect(data().units[id].stock.regolith ?? 0).toBeLessThanOrEqual(1);
    }
    WorldManager.setGlobalPlayerPosition(new Vector3(13900, 0, 6500));
    await load();
    // Previously cut loose rubble can be collected even before grids return.
    expect(remoteHeight(camps[0].x, camps[0].z)).toBeNull();
    for (let i = 0; i < 230; i++) {
      await tick();
      if (
        camps.every(
          ({ id }) => quarryReplacement(id) && received(id) > 2 && !data().quarryFreight?.length
        )
      )
        break;
    }
    for (const { id } of camps) {
      const next = quarryReplacement(id);
      expect(
        next,
        JSON.stringify([data().quarries, useQuarryStore().message, data().units[id + '-truck']])
      ).toBeDefined();
      expect(next!.paidMaterials).toEqual({ Iron: 3, Wire: 2, Regolith: 2 });
      expect(useMachineStore().isMachineEnabled(id)).toBe(false);
      expect(groundDeposit(mine(id), data().groundSpent).left).toBe(0);
      expect(data().units[id + '-depot'].stock.iron ?? 0).toBe(id === 'west' ? 3 : 0);
      expect(data().units[id + '-truck'].sourceId).toBe(next!.id);
      expect(data().units[id + '-truck'].destinationId).toBe(id + '-depot');
      expect(received(id), JSON.stringify(data().units[id + '-truck'])).toBeGreaterThan(2);
      expect(orderFor(data(), next!.id)?.budget).toBe(0);
      expect(groundDeposit(next!, data().groundSpent).left).toBeLessThan(360);
    }
    // Advance both replacements to their last two units. The western district
    // authorizes one more purchase. The eastern one remains in review mode.
    const [west, east] = camps.map((c) => quarryReplacement(c.id)!);
    await useProductionStore().transact(({ production: p }) => {
      for (const rig of [west, east]) {
        const cell = groundDeposit(rig, p.groundSpent, p.groundCapacity);
        p.groundSpent[cell.key] = cell.capacity - 2;
      }
      unitFor(p, 'west-depot').stock.wire = 2;
      unitFor(p, 'east-depot').stock.wire = 2;
      unitFor(p, 'east-depot').stock.iron = 3;
      return '';
    });
    expect(await useQuarryStore().configure(west.id, ['west-truck'], 1)).toBe(true);
    for (let i = 0; i < 790; i++) {
      await tick();
      if (
        quarryReplacement(west.id) &&
        !data().quarryFreight?.length &&
        orderFor(data(), east.id)?.candidate
      )
        break;
    }
    const third = quarryReplacement(west.id);
    expect(third, JSON.stringify([data().quarries, data().units['west-truck']])).toBeDefined();
    expect(data().units['west-truck'].sourceId).toBe(third!.id);
    expect(
      data().quarryFreight ?? [],
      JSON.stringify([
        data().units['west-truck'],
        data().units[third!.id],
        third!.globalPosition,
        data().quarries,
      ])
    ).toHaveLength(0);
    expect(quarryReplacement(east.id)).toBeUndefined();
    expect(orderFor(data(), east.id)?.candidate, JSON.stringify(data().quarries)).toBeDefined();
    expect(data().units['east-depot'].stock.iron).toBe(3);
    expect(scene.meshes).toHaveLength(0);
    expect(window.terrainManager).toBeUndefined();
    const cuts = JSON.stringify(data().excavation?.patches);
    WorldManager.setGlobalPlayerPosition(new Vector3(camps[0].x, 0, camps[0].z));
    await load();
    expect(JSON.stringify(data().excavation?.patches)).toEqual(cuts);
    for (const { id, x, z } of camps) {
      await warmRemoteTerrain(x, z);
      const stroke = Object.values(data().excavation!.patches)
        .flatMap((p) => p.cuts)
        .find((c) => Math.hypot(c.center.x - x, c.center.z - z) < 9)!;
      const p = stroke.center;
      const floor = colonyNavigation(scene, toRaw(data())).ground.sample(p);
      expect(floor).not.toBeNull();
      expect(floor!).toBeLessThan(remoteHeight(p.x, p.z)! - 0.4);
      expect(data().units[id + '-truck'].sourceId).toBe(id === 'west' ? third!.id : east.id);
    }
  } finally {
    window.terrainManager = original;
    WorldManager.setGlobalPlayerPosition(origin);
    scene.dispose();
    engine.dispose();
  }
}, 60000);
