import { Resource } from '@/models/inventory/Resource';

export class WaterIce extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'water_ice',
      name: 'Water Ice',
      quantity,
      iconPath: '/resources/graphics/textures/items/water_ice.svg',
      type: 'resource',
      stackable: true,
      maxStackSize: 30,
      consumable: false,
    });
  }
  public override getColor() {
    return '#a3d5e7';
  }
  public override getCategory() {
    return 'Polar Resources';
  }
  public override getDescription() {
    return 'Harvested H₂O ice. Melt and purify it in the Craft hub to produce water. Each unit is 1 kg.';
  }
}
