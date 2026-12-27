import { Resource } from '@/models/inventory/Resource';
/** Raw vein material, distinct from refined construction iron. */
export class IronOre extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'iron_ore',
      name: 'Iron Ore',
      quantity,
      iconPath: '/resources/graphics/textures/items/iron_ore.jpg',
      type: 'ore',
      stackable: true,
      maxStackSize: 30,
      consumable: false,
    });
  }
  public override getColor() {
    return '#a64c2e';
  }
  public override getCategory() {
    return 'Raw Ores';
  }
  public override getDescription() {
    return 'Rust-red iron-bearing rock from a finite underground vein. Refine 2 Iron Ore into 1 Iron.';
  }
}
