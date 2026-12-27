import { Resource } from '@/models/inventory/Resource';
/** Quartz-rich raw rock, distinct from purified silicon and finished wafers. */
export class SilicaOre extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'silica_ore',
      name: 'Silica Ore',
      quantity,
      iconPath: '/resources/graphics/textures/items/silica_ore.jpg',
      type: 'ore',
      stackable: true,
      maxStackSize: 30,
      consumable: false,
    });
  }
  public override getColor() {
    return '#e9dfc8';
  }
  public override getCategory() {
    return 'Raw Ores';
  }
  public override getDescription() {
    return 'Pale quartz-rich rock from a finite underground vein. Refine 2 Silica Ore into 1 Silicon.';
  }
}
