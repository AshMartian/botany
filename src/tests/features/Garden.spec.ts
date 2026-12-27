import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { fireEvent, render, screen, waitFor } from '@testing-library/vue';
import { DOME, advanceBiology, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { newProduction } from '@/models/machines/Production';
import {
  advanceGarden,
  crops,
  manageGarden,
  validGarden,
  type Garden,
} from '@/models/biology/Garden';
import { gardenView } from '@/models/biology/GardenView';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import DomeGarden from '@/views/gui/DomeGarden.vue';

function growingDome() {
  const b = newBiosphere();
  b.research = 70;
  const h = (b.beds.iris = newHabitat('iris'));
  h.growth = 0.72;
  h.nutrients = 90;
  return { b, h };
}

it('gates planting on research, maturity, nutrients and a living dome', () => {
  const { b, h } = growingDome();
  const plant = () => manageGarden(b, 'iris', { kind: 'sow', crop: 'melon', index: 1 });
  h.growth = 0.71;
  expect(plant).toThrow(/72%/);
  h.growth = 1;
  b.research = 69;
  expect(plant).toThrow(/succession/);
  b.research = 70;
  h.health = 0;
  expect(plant).toThrow(/died/);
  h.health = 1;
  h.nutrients = 5;
  expect(plant).toThrow(/Feed/);
  expect(h.nutrients).toBe(5);
  h.nutrients = 18;
  plant();
  expect(plant).toThrow(/empty/);
  expect(h.nutrients).toBe(10);
  expect(() => manageGarden(b, 'iris', { kind: 'pick', index: 1 })).toThrow(/ripe/);
  if (!h.garden) throw Error('Missing garden');
  expect(validGarden(h.garden)).toBe(true);
  expect(validGarden({ ...h.garden, plots: [] })).toBe(false);
  expect(validGarden({ ...h.garden, produce: -1 })).toBe(false);
  expect(
    validGarden({
      plots: [{ crop: 'toString', growth: 0.5 }, null, null],
      produce: 1,
    } as unknown as Garden)
  ).toBe(false);
});

it('grows garden plots in the production simulation before the membrane reaches maturity', () => {
  const { b, h } = growingDome();
  const state = newProduction();
  state.biology = b;
  manageGarden(b, 'iris', { kind: 'sow', index: 0, crop: 'cap' });
  const site = {
    id: 'iris',
    blueprintId: DOME,
    position: { x: 0, y: 0, z: 0 },
  };
  advanceBiology(state, [site], () => 1, { x: 0, z: 0 });
  expect(h.growth).toBeLessThan(1);
  expect(h.garden?.plots[0]?.growth).toBeCloseTo(1 / crops.cap.seconds);
});

it('reserves hand-picked crops or lets a gardener harvest and replant one bed per tick', () => {
  const { b, h } = growingDome();
  for (const [i, crop] of (['cap', 'berry', 'melon'] as const).entries())
    manageGarden(b, 'iris', { kind: 'sow', crop, index: i });
  manageGarden(b, 'iris', { kind: 'crew', enabled: false });
  for (let i = 0; i < crops.cap.seconds; i++) advanceGarden(h, false);
  expect(h.garden?.plots[0]?.growth).toBe(1);
  expect(h.garden?.plots[1]?.growth).toBeCloseTo(48 / 105);
  for (let i = 0; i < 100; i++) advanceGarden(h, true);
  expect(h.garden?.produce).toBe(0);
  manageGarden(b, 'iris', { kind: 'pick', index: 2 });
  expect(h.garden?.produce).toBe(6);
  expect(() => manageGarden(b, 'iris', { kind: 'pick', index: 2 })).toThrow();
  manageGarden(b, 'iris', { kind: 'crew', enabled: true });
  expect(advanceGarden(h, true)).toBe(1);
  expect(h.garden?.plots[0]).toEqual({ crop: 'cap', growth: 0 });
  expect(h.nutrients).toBe(58);
  h.nutrients = 0;
  expect(advanceGarden(h, true)).toBe(3);
  expect(h.garden?.plots).toEqual([{ crop: 'cap', growth: 0 }, null, null]);
  expect(h.garden?.produce).toBe(10);
});

it('keeps all crops out of the airlock and disposes harvested batches', () => {
  const { b, h } = growingDome();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const root = new TransformNode('dome', scene);
    const draw = gardenView(root);
    for (const [index, crop] of (['cap', 'berry', 'melon'] as const).entries())
      manageGarden(b, 'iris', { kind: 'sow', crop, index });
    draw(h, 0);
    const sprout = scene.meshes[1];
    const height = sprout.scaling.y;
    advanceGarden(h, false);
    draw(h, 0.1);
    expect(scene.meshes[1]).toBe(sprout);
    expect(sprout.scaling.y).toBeGreaterThan(height);
    for (let i = 0; i < 180; i++) advanceGarden(h, false);
    draw(h, 1);
    expect(sprout.isDisposed()).toBe(true);
    expect(scene.meshes).toHaveLength(4);
    for (const mesh of scene.meshes) {
      mesh.computeWorldMatrix(true);
      expect(mesh.getBoundingInfo().boundingBox.maximumWorld.z).toBeLessThan(4.09);
      expect(mesh.isPickable || mesh.checkCollisions).toBe(false);
    }
    manageGarden(b, 'iris', { kind: 'pick', index: 1 });
    draw(h, 2);
    expect(scene.meshes).toHaveLength(3);
    h.health = 0;
    draw(h, 3);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('plants, tends and harvests through the console with persisted production transactions', async () => {
  setActivePinia(createPinia());
  const pack = useInventoryStore(),
    p = useProductionStore();
  usePlayerStore().setPlayerId('horticulture');
  useBuildingStore().placedBuildings = [
    {
      id: 'iris',
      blueprintId: DOME,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'horticulture',
    },
  ];
  await pack.initializeInventory('horticulture');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  expect(await p.load()).toBe(true);
  expect(
    await p.transact(({ production }) => {
      production.biology = growingDome().b;
      return '';
    })
  ).toBe(true);
  const bed = () => p.data.biology?.beds.iris;
  render(DomeGarden, { props: { id: 'iris' } });
  await fireEvent.update(screen.getByLabelText('Choose crop'), 'berry');
  await fireEvent.click(screen.getByRole('button', { name: 'Plant Left bed' }));
  await screen.findByText('Sunberries planted.');
  expect(bed()?.garden?.plots[0]?.crop).toBe('berry');
  await fireEvent.click(screen.getByRole('button', { name: 'Tend Left bed' }));
  await waitFor(() => expect(bed()?.garden?.plots[0]?.growth).toBe(0.25));
  expect(await p.manageGarden('iris', { kind: 'tend', index: 0 })).toBe(false);
  expect(bed()?.nutrients).toBe(78);
  expect(
    await p.transact(({ production }) => {
      if (!production.biology) throw Error('Missing habitat');
      for (let i = 0; i < 90; i++) advanceGarden(production.biology.beds.iris, false);
      return '';
    })
  ).toBe(true);
  await fireEvent.click(screen.getByRole('button', { name: 'Pick Left bed' }));
  await waitFor(() => expect(bed()?.garden?.produce).toBe(3));
  p.$reset();
  expect(await p.load()).toBe(true);
  expect(bed()?.garden?.plots[0]).toBeNull();
  expect(bed()?.garden?.produce).toBe(3);
});
