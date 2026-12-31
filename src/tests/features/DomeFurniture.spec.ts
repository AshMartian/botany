import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
import { FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, it, expect } from 'vitest';
import { nextTick } from 'vue';
import {
  domeScale,
  domeFloorY,
  domeChoices,
  domeIssue,
  domeItems,
  domeSnap,
  domeSlots,
} from '@/models/building/DomeFurniture';
import type { Item } from '@/models/building/InteriorLayout';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import BuildingSpawnService, { removedSites } from '@/services/BuildingSpawnService';
import { crewRoute, rooms } from '@/services/CrewRoute';
import { SOL, type Resident } from '@/services/Residents';

beforeEach(() => setActivePinia(createPinia()));
function dome(): PlacedBuildingData {
  return {
    id: 'furnished-home',
    blueprintId: 'habitat_dome_01',
    anchorVersion: 2,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'test',
  };
}
const items: Item[] = domeSlots.map((p, i) => ({ ...p, kind: domeChoices[i % 3], turn: i }));
it('validates local drop targets, supported furniture and non-overlapping rotations', () => {
  const site = dome();
  expect(domeIssue(site, items)).toBe('');
  expect(domeSnap({ x: 2, z: -0.4 })).toEqual(domeSlots[2]);
  for (const bad of [
    [items[1], items[1]],
    [{ ...items[0], turn: 4 }],
    [{ ...items[0], turn: NaN }],
    [{ ...items[0], kind: 'sofa' as const }],
    [{ ...items[0], x: Infinity }],
    [{ ...items[0], z: 0 }],
    [...items, items[0]],
  ]) {
    expect(domeIssue(site, bad)).toBeTruthy();
    expect(domeItems({ ...site, domeFurniture: bad })).toEqual([]);
  }
  expect(domeIssue({ ...site, blueprintId: 'commons_01' }, items)).toBeTruthy();
});
it('leaves both walking lanes and seated contact positions clear in every bay assignment', () => {
  const radius = 0.4 * domeScale;
  let clearance = Infinity;
  // Four rotations exercise every module at each station. A full sol includes
  // the two side-by-side seats in the commons and shifts at all four stations.
  for (const layout of ['0123', '1230', '2301', '3012']) {
    for (let bed = 0; bed < 4; bed++) {
      const crew: Resident = {
        bed,
        id: bed + 1,
        name: 'Tester',
        home: 'home',
        role: bed % 2 ? 'tend' : 'operate',
        nutrition: 100,
        hydration: 100,
        energy: 100,
        social: 100,
        bonds: {},
        harvest: 0,
        dispatch: 0,
        charge: 0,
      };
      for (let t = 0; t < SOL; t += 0.1) {
        const p = crewRoute(t, bed, 0, true, layout, crew);
        for (const slot of domeSlots) {
          const dx = Math.max(0, Math.abs(slot.x - p.x) - radius);
          const dz = Math.max(0, Math.abs(slot.z - p.z) - radius);
          clearance = Math.min(clearance, Math.hypot(dx, dz));
        }
      }
    }
  }
  expect(clearance).toBeGreaterThan(0.3);
});
it('preserves furniture through reload and rejects stale saves without changing the live arrangement', async () => {
  const db = await openDB('game-buildings', 2, {
    upgrade(db) {
      db.createObjectStore('placed-structures', { keyPath: 'id' });
    },
  });
  const site = dome(),
    store = useBuildingStore(),
    table = 'placed-structures';
  store.placedBuildings = [site];
  try {
    await db.put(table, { ...site, other: 'preserved' });
    const inventory = useInventoryStore();
    await inventory.initializeInventory('resident-DomeFurniture');
    for (const item of ['iron', 'water', 'regolith', 'wire', 'silicon_wafer'])
      await inventory.addItem('resident-DomeFurniture', productionItem(item, 15));
    const draft = items.map((i) => ({ ...i }));
    const commit = store.refurnish(site.id, draft);
    draft[0].turn = 3;
    expect(await commit).toBe(true);
    expect((await db.get(table, site.id)).other).toBe('preserved');
    expect(domeItems(site)).toEqual(items);
    await store.saveIrrigation([site.id]);
    await store.initializeBuildingStore();
    const restored = store.placedBuildings.find((s) => s.id === site.id);
    expect(restored?.domeFurniture).toEqual(items);
    await db.put(table, { ...site, domeFurniture: [items[2]] });
    expect(await store.refurnish(site.id, [])).toBe(false);
    expect(restored?.domeFurniture).toEqual(items);
    await store.saveIrrigation([site.id]);
    expect((await db.get(table, site.id)).domeFurniture).toEqual([items[2]]);
    expect(store.isPlacementPending).toBe(false);
  } finally {
    await db.delete(table, site.id);
    db.close();
  }
});
it('mounts actual custom pieces only in close interiors and preserves them through room swaps', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera('viewer', new Vector3(0, 1, -55), scene);
  const store = useBuildingStore();
  const site = dome();
  site.domeFurniture = items;
  store.placedBuildings = [site];
  const frame = (z: number) => {
    camera.position.z = z;
    scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  const custom = () => scene.meshes.filter((m) => m.metadata?.domeFurniture);
  try {
    await BuildingSpawnService.spawnSingleBuilding(scene, store, site);
    frame(-55);
    expect(custom()).toHaveLength(0);
    frame(-6);
    expect(new Set(custom().map((m) => m.metadata.domeIndex)).size).toBe(items.length);
    const initial = custom();
    for (const mesh of initial) {
      const item = items[mesh.metadata.domeIndex];
      expect(mesh.checkCollisions || mesh.isPickable || !!mesh.metadata.planters).toBe(false);
      expect(mesh.getAbsolutePosition().y).toBeCloseTo(domeFloorY);
      const box = mesh.getBoundingInfo().boundingBox;
      expect(box.minimumWorld.x).toBeGreaterThanOrEqual(item.x - 0.2);
      expect(box.maximumWorld.x).toBeLessThanOrEqual(item.x + 0.2);
      expect(box.minimumWorld.z).toBeGreaterThanOrEqual(item.z - 0.2);
      expect(box.maximumWorld.z).toBeLessThanOrEqual(item.z + 0.2);
    }
    // Project the largest allowed piece onto both axes of each bay's local
    // geometry. Check every bay in all four orientations, including after swaps.
    const fixtures = scene.meshes.filter((m) => m.metadata?.bayIndex >= 0);
    expect(fixtures.length).toBeGreaterThan(0);
    for (const { angle } of rooms) {
      const c = Math.cos((angle * Math.PI) / 180),
        s = Math.sin((angle * Math.PI) / 180);
      const extent = 0.2 * (Math.abs(c) + Math.abs(s));
      for (const { x, z } of domeSlots) {
        const u = c * x - s * z,
          v = s * x + c * z;
        for (const mesh of fixtures) {
          const { minimum, maximum } = mesh.getBoundingInfo().boundingBox;
          const gap = Math.max(minimum.x - u, u - maximum.x, minimum.z - v, v - maximum.z);
          expect(gap, mesh.name).toBeGreaterThan(extent);
        }
      }
    }
    useColonyStore().data.layouts[site.id] = '3120';
    await nextTick();
    expect(initial.every((m) => !m.isDisposed())).toBe(true);
    const count = scene.materials.length;
    frame(-55);
    expect(initial.every((m) => m.isDisposed())).toBe(true);
    frame(-6);
    expect(scene.materials.length).toBe(count);
    expect(custom()).toHaveLength(initial.length);
    store.placedBuildings[0].domeFurniture = [items[1]];
    await nextTick();
    expect(custom().length).toBeGreaterThan(0);
    expect(custom().every((m) => m.metadata.domeIndex === 0)).toBe(true);
    store.placedBuildings[0].domeFurniture = [];
    await nextTick();
    expect(custom()).toHaveLength(0);
  } finally {
    BuildingSpawnService.despawnSingleBuilding(scene, site.id);
    scene.dispose();
    engine.dispose();
  }
});

it('keeps an existing dome bound to the current room site across snapshot replacements and shell swaps', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const store = useBuildingStore(),
    original = dome();
  store.placedBuildings = [original];
  const pieces = () => scene.meshes.filter((mesh) => mesh.metadata?.domeFurniture);
  try {
    await BuildingSpawnService.spawnSingleBuilding(scene, store, store.placedBuildings[0], true);
    const root = scene.transformNodes.find((node) => node.metadata?.buildingId === original.id);
    const shell = root?.getChildMeshes().find((mesh) => mesh.metadata?.glazedHabitat);
    if (!root || !shell) throw Error('Missing dome shell.');
    shell.setEnabled(false);
    expect(pieces()).toHaveLength(0);
    store.placedBuildings = [dome()];
    await BuildingSpawnService.spawnPlacedBuildings(scene, store, true);
    store.placedBuildings[0].domeFurniture = [items[0]];
    await nextTick();
    const before = pieces();
    expect(before.length).toBeGreaterThan(0);
    shell.setEnabled(true);
    expect(before.every((mesh) => mesh.isDisposed())).toBe(true);
    shell.setEnabled(false);
    expect(pieces()).toHaveLength(before.length);
    store.placedBuildings = [{ ...dome(), domeFurniture: [] }];
    await nextTick();
    expect(pieces()).toHaveLength(0);
    expect(root.isDisposed()).toBe(false);
    expect(scene.transformNodes.find((n) => n.metadata?.buildingId === original.id)).toBe(root);
  } finally {
    engine.dispose();
  }
});

it.each([false, true])(
  'matches a large room in linear ID reads, including optional solo spawns (changed=%s)',
  (changed) => {
    let reads = 0;
    const list = (start: number) =>
      Array.from({ length: 1000 }, (_, i) => ({
        get id() {
          reads++;
          return String(i + start);
        },
      }));
    const old = list(0),
      next = list(changed ? 10 : 0);
    const expected = changed ? Array.from({ length: 10 }, (_, i) => String(i)) : [];
    expect([...removedSites(old, next)]).toEqual(expected);
    expect(reads).toBeLessThanOrEqual(3000);
    reads = 0;
    const additions: string[] = [];
    expect([
      ...removedSites(old, next, (site, prior) => {
        if (!prior) additions.push(site.id);
      }),
    ]).toEqual(expected);
    expect(additions).toEqual(expected.map((id) => String(1000 + Number(id))));
    expect(reads).toBeLessThanOrEqual(4000);
  }
);
