import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, screen, waitFor } from '@testing-library/vue';
import { openDB } from 'idb';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import FlowerPlots from '@/views/gui/FlowerPlots.vue';
import GrovePanel from '@/views/gui/GrovePanel.vue';
import PlanterPanel from '@/views/gui/PlanterPanel.vue';
import { expect, it } from 'vitest';
import { NullEngine, Scene, TransformNode, PBRMaterial } from '@babylonjs/core';
import {
  DOME,
  GLASSHOUSE,
  advanceBiology,
  newBiosphere,
  newHabitat,
  validBiosphere,
} from '@/models/biology/Biosphere';
import {
  kindOf,
  wildFlower,
  wildPlant,
  type FlowerPlot,
  type PlantKind,
} from '@/models/biology/FlowerGenes';
import { flowerView } from '@/models/biology/FlowerView';
import { witherSeconds } from '@/models/biology/PlantClimate';
import { advanceGarden, harvestFruit, ripe } from '@/models/biology/Garden';
import { addPlant, advancePlanters, advanceGrove } from '@/models/biology/GrovePlants';
import { newProduction } from '@/models/machines/Production';
import { SEEDER, pantryCapacity } from '@/models/machines/Irrigation';
import { planPantry } from '@/stores/colonyStore';

const plot = (kind: PlantKind = 'vine'): FlowerPlot => ({
  genes: wildPlant('eden', 0, kind),
  growth: 1,
});
function required<T>(value: T | undefined) {
  if (value === undefined) throw Error('Expected an established plot.');
  return value;
}
function setup(type = DOME) {
  const state = newProduction();
  const bio = (state.biology = newBiosphere());
  bio.research = 96;
  const bed = (bio.beds.eden = newHabitat('eden'));
  bed.growth = bed.forest = 1;
  bed.nutrients = 80;
  bed.contained = true;
  const site = { id: 'eden', position: { x: 0, y: 0, z: 0 }, blueprintId: type };
  const tick = (powered = true) => advanceBiology(state, [site], () => +powered, { x: 0, z: 0 });
  return { state, bio, bed, site, tick };
}

it.each([DOME, GLASSHOUSE])(
  'handles power loss, recovery, death and native recolonisation in %s',
  (type) => {
    const { bio, bed, tick } = setup(type);
    tick();
    const founders = bed.plants?.map((p) => kindOf(p.genes));
    expect(founders).toContain('tree');
    addPlant(bed, wildPlant('keeper', 0, 'vine'), { x: 1, z: -4 }, 'sown');
    const plants = required(bed.plants);
    const sown = plants[plants.length - 1];
    if (type === DOME) required(bed.flowers)[0] = plot('mushroom');
    expect(validBiosphere(bio)).toBe(true);
    const growth = sown.growth;
    for (let t = 0; t < 22; t++) tick(false);
    expect(sown.growth).toBe(growth);
    expect(sown.health).toBeLessThan(1);
    for (let t = 0; t < 30; t++) tick();
    expect(sown.health).toBe(1);
    expect(sown.growth).toBeGreaterThan(growth);
    for (let t = 0; t < 180 && sown.health !== 0; t++) tick(false);
    expect(sown.health).toBe(0);
    expect(ripe(sown)).toBe(false);
    expect(plants).toContain(sown);
    for (let t = 0; t < witherSeconds; t++) tick(false);
    expect(plants).not.toContain(sown);
    // Native strains can tolerate the outage for longer than the sown vine.
    for (let t = 0; t < 30 && plants.length; t++) tick(false);
    expect(plants).toHaveLength(0);
    expect(new Set(bed.lostSources)).toEqual(new Set(founders));
    expect(validBiosphere(JSON.parse(JSON.stringify(bio)))).toBe(true);
    tick();
    expect(bed.plants?.map((p) => kindOf(p.genes))).toEqual(founders);
    expect(bed.plants?.every((p) => p.source === 'wild')).toBe(true);
    expect(bed.lostSources).toBeUndefined();
    if (type === DOME) expect(bed.flowers?.[0].genes).toEqual(wildFlower('eden', 0));
    // A cleared plot in an existing save doesn't count as a natural loss.
    bed.plants = [];
    tick();
    expect(bed.plants).toEqual([]);
  }
);

it('keeps a saved native seed source pending until food is available and never exceeds floor capacity', () => {
  const { bed, site } = setup(GLASSHOUSE);
  bed.lostSources = ['tree'];
  for (let i = 0; i < 24; i++)
    addPlant(bed, wildPlant('garden', i, 'flower'), { x: 1, z: 1 }, 'sown');
  const tick = () => advanceGrove(site, [site], bed, true, false);
  tick();
  expect(bed.plants).toHaveLength(24);
  bed.plants?.pop();
  bed.nutrients = 0;
  const weak = required(bed.plants)[0];
  tick();
  expect(weak.health).toBeLessThan(1);
  expect(bed.plants).toHaveLength(23);
  bed.nutrients = 10;
  tick();
  expect(bed.plants).toHaveLength(24);
  expect(bed.lostSources).toBeUndefined();
});

it('credits one harvest per gardener stop, gives a ripe bed priority and respects manual picking', () => {
  const { bed, bio } = setup();
  bed.garden = {
    plots: [
      { crop: 'cap', growth: 1 },
      { crop: 'melon', growth: 0.1 },
      { crop: 'berry', growth: 0.1 },
    ],
    produce: 0,
    manual: true,
  };
  bed.flowers = [{ ...plot('tree'), fruit: 1 }, plot('flower'), plot('flower')];
  addPlant(bed, plot().genes, { x: 3, z: 3 }, 'sown');
  const vine = required(bed.plants)[0];
  vine.growth = vine.fruit = 1;
  const pick = () => advanceGarden(bed, true, { index: 0, hungry: false });
  expect(pick()).toBe(0);
  bed.garden.manual = false;
  expect(advanceGarden(bed, true, { hungry: false })).toBe(0);
  expect(pick()).toBe(1);
  expect(pick()).toBe(2);
  expect(pick()).toBe(1);
  expect(pick()).toBe(0);
  expect(bed.garden.produce).toBe(4);
  expect(vine.growth).toBe(1);
  expect(() => harvestFruit(bio, 'eden', vine)).toThrow(/ripe/);
  expect(() => harvestFruit(bio, 'eden', { ...plot(), fruit: 1, health: 0 })).toThrow(/living/);
  expect(bed.garden.produce).toBe(4);
});

it('ripens fruit from legacy records and preserves partial credits in a full pantry across saves and removal', () => {
  const { bed, bio, site, state, tick } = setup(GLASSHOUSE);
  const home = { ...site, id: 'home', blueprintId: 'residential_tower_01' };
  const seeder = { ...site, id: 'moss', blueprintId: SEEDER };
  const sites = [site, home, seeder];
  addPlant(bed, plot().genes, { x: 3, z: 3 }, 'sown');
  const vine = required(bed.plants)[0];
  vine.growth = 1;
  const tree = plot('tree');
  bio.planters = { home: { 'lobby-1': tree } };
  expect(validBiosphere(bio)).toBe(true);
  for (let t = 0; t < 44; t++) advanceGrove(site, sites, bed, true, false);
  expect(ripe(vine)).toBe(false);
  advanceGrove(site, sites, bed, true, false);
  expect(ripe(vine)).toBe(true);
  harvestFruit(bio, site.id, vine);
  expect(bed.garden?.produce).toBe(1);
  expect(vine.growth).toBe(1);
  for (let t = 0; t < 60; t++) advancePlanters(bio, sites, () => 1, state);
  expect(ripe(tree)).toBe(true);
  harvestFruit(bio, home.id, tree);
  harvestFruit(bio, seeder.id, { ...plot(), fruit: 1 });
  expect(bio.planterProduce).toEqual({ home: 2, moss: 1 });
  for (let t = 0; t < 150; t++) advancePlanters(bio, sites, () => 0, state);
  expect(bio.planters).toEqual({});
  expect(bio.planterProduce).toEqual({ home: 2, moss: 1 });
  bed.nutrients = 0;
  const cap = pantryCapacity(sites);
  const ledger = { food: cap, disabled: {}, gardenReceipts: {} };
  expect(planPantry(sites, ledger, 1, bio).receipts).toEqual({});
  ledger.food = cap - 1.5;
  const first = planPantry(sites, ledger, 1, bio);
  expect(first.receipts).toEqual({ eden: 1, home: 0.5 });
  ledger.gardenReceipts = first.receipts;
  ledger.food = 0;
  const saved = JSON.parse(JSON.stringify(bio));
  expect(validBiosphere(saved)).toBe(true);
  const rest = planPantry(sites, ledger, 1, saved);
  expect(rest.food).toBe(2.5);
  Object.assign(ledger.gardenReceipts, rest.receipts);
  expect(planPantry(sites, ledger, 1, saved).food).toBe(0);
  tick();
  expect(bio.planterProduce).toEqual({});
});

it('drops picked fruit from a cached mesh, restores a recovering plant and fades its dead stem in place', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const root = new TransformNode('grove', scene);
    const bed = newHabitat('grove');
    bed.growth = 1;
    addPlant(bed, plot('tree').genes, { x: 3, z: 3 }, 'sown');
    const p = required(bed.plants)[0];
    p.growth = p.fruit = 1;
    const show = flowerView(root);
    show(bed, 1);
    const fruit = scene.meshes[0];
    p.fruit = 0;
    show(bed, 1);
    expect(fruit.isDisposed()).toBe(true);
    const tree = scene.meshes[0];
    const material = tree.material as PBRMaterial;
    const fresh = material.albedoColor.clone();
    p.health = 0.3;
    show(bed, 1);
    expect(material.albedoColor.g).toBeLessThan(fresh.g);
    p.health = 1;
    show(bed, 1);
    expect(material.albedoColor.equals(fresh)).toBe(true);
    p.health = 0;
    p.wither = 12;
    show(bed, 1);
    expect(scene.meshes[0]).toBe(tree);
    expect(root.getChildTransformNodes()[0].scaling.y).toBeLessThan(1);
    bed.plants = [];
    show(bed, 1);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('uses the same persisted credit for planter, bed and tree buttons, without collecting seeds', async () => {
  setActivePinia(createPinia());
  const inventory = useInventoryStore(),
    p = useProductionStore();
  const player = 'grove-harvest';
  usePlayerStore().setPlayerId(player);
  useBuildingStore().placedBuildings = [
    ['eden', DOME],
    ['lobby', 'residential_tower_01'],
  ].map(([id, blueprintId], i) => ({
    id,
    blueprintId,
    position: { x: i * 23, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  }));
  await inventory.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  expect(await p.load()).toBe(true);
  expect(
    await p.transact(({ production }) => {
      const { bed, bio } = setup();
      production.biology = bio;
      bed.flowers = [{ ...plot(), fruit: 1 }, plot('flower'), plot('flower')];
      addPlant(bed, plot('tree').genes, { x: 3, z: -3 }, 'sown');
      const tree = required(bed.plants)[0];
      tree.growth = tree.fruit = 1;
      bio.planters = { lobby: { 'lobby-1': { ...plot('tree'), fruit: 1 } } };
      return '';
    })
  ).toBe(true);
  const credit = () => p.data.biology?.beds.eden.garden?.produce;
  const bed = render(FlowerPlots, { props: { id: 'eden' } });
  await fireEvent.click(screen.getByRole('button', { name: /Pick fruit/ }));
  await waitFor(() => expect(credit()).toBe(1));
  expect(await p.managePlants('eden', { kind: 'fruitBed', index: 0 })).toBe(false);
  bed.unmount();
  const grove = render(GrovePanel, { props: { id: 'eden' } });
  await fireEvent.update(screen.getByLabelText('Inspect grove plant'), '1');
  await fireEvent.click(screen.getByRole('button', { name: /Pick fruit/ }));
  await waitFor(() => expect(credit()).toBe(3));
  grove.unmount();
  const home = render(PlanterPanel, { props: { id: 'lobby' } });
  await fireEvent.click(screen.getByRole('button', { name: /Pick fruit/ }));
  await waitFor(() => expect(p.data.biology?.planterProduce?.lobby).toBe(2));
  home.unmount();
  p.$reset();
  expect(await p.load()).toBe(true);
  expect(credit()).toBe(3);
  expect(p.data.biology?.planterProduce?.lobby).toBe(2);
  expect(inventory.items.filter((item) => item.id === 'flower_seed')).toEqual([]);
  expect(await p.managePlants('eden', { kind: 'fruit', plantId: 1 })).toBe(false);
  expect(await p.managePlants('lobby', { kind: 'fruitPot', slot: 'lobby-1' })).toBe(false);
});
