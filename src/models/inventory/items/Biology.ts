import { Resource } from '../Resource';
import { originKinds, type FlowerGenes } from '../../biology/FlowerGenes';

export class SoySeed extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'soy_seed',
      name: 'Soy Seed',
      quantity,
      stackable: true,
      maxStackSize: 99,
      iconPath: '/resources/graphics/textures/items/soy_seed.svg',
    });
  }
  override getDescription() {
    return 'Sow in a Hydroponic Garden. Each harvest saves seeds.';
  }
}

export class Nutrients extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'nutrients',
      name: 'Nutrients',
      quantity,
      stackable: true,
      maxStackSize: 30,
      iconPath: '/resources/graphics/textures/items/nutrients.svg',
    });
  }
  override getDescription() {
    return 'Mix with regolith for two enriched soil.';
  }
}

export class Food extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'food',
      name: 'Food',
      quantity,
      stackable: true,
      maxStackSize: 30,
      iconPath: '/resources/graphics/textures/items/food.svg',
    });
  }
  override getDescription() {
    return 'Serve within three sols. Powered freezers pause spoilage.';
  }
}

export class SpoiledFood extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'spoiled_food',
      name: 'Spoiled Food',
      quantity,
      stackable: true,
      maxStackSize: 30,
      iconPath: '/resources/graphics/textures/items/spoiled_food.svg',
    });
  }
  override getDescription() {
    return 'Send to a Bio Digester for methane and nutrients.';
  }
}

export class EnrichedSoil extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'enriched_soil',
      name: 'Enriched Soil',
      quantity,
      stackable: true,
      maxStackSize: 20,
      iconPath: '/resources/graphics/textures/items/enriched_soil.svg',
    });
  }
  override getDescription() {
    return 'Boost soy harvests by 25% for four full trays.';
  }
}

export class Biomass extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'biomass',
      name: 'Biomass',
      quantity,
      stackable: true,
      maxStackSize: 30,
      iconPath: '/resources/graphics/textures/items/biomass.svg',
    });
  }
  override getDescription() {
    return 'Reclaim soil, recover soy seeds or craft methane at level 3.';
  }
}

export class Soil extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'soil',
      name: 'Soil',
      quantity,
      stackable: true,
      maxStackSize: 20,
      iconPath: '/resources/graphics/textures/items/soil.svg',
    });
  }
  override getDescription() {
    return 'Plant gardens, mycelium, glasshouses and living domes.';
  }
}
export class MyceliumCulture extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'mycelium_culture',
      name: 'Mycelium Culture',
      quantity,
      stackable: true,
      maxStackSize: 20,
      placeableBlueprintId: 'mycelium_bed_01',
      iconPath: '/resources/graphics/textures/items/mycelium_culture.svg',
    });
  }
  override getDescription() {
    return 'Plant a surface bed. Supply water or soil to spread hyphae.';
  }
}
export class DomeSpore extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'dome_spore',
      name: 'Dome Spore',
      quantity,
      stackable: false,
      maxStackSize: 1,
      placeableBlueprintId: 'living_dome_01',
      iconPath: '/resources/graphics/textures/items/dome_spore.svg',
    });
  }
  override getDescription() {
    return 'Plant to grow a living dome. Mature domes produce more spores.';
  }
}

export class FlowerSeed extends Resource {
  constructor(quantity = 1, flower?: FlowerGenes) {
    super({
      id: 'flower_seed',
      name: flower ? flower.name + ' seed' : 'Plant Seed',
      quantity,
      flower,
      stackable: false,
      maxStackSize: 1,
      iconPath: '/resources/graphics/textures/items/flower_seed.svg',
    });
  }
  override getDescription() {
    const traits = this.flower
      ? `Generation ${this.flower.generation} · ${this.flower.pioneer ?? originKinds(this.flower).join(' × ')}. `
      : '';
    return (
      traits +
      'Plant indoors or spray hardy seeds from a Moss Seeder. Splice two seeds at a Biological Research Center.'
    );
  }
}
