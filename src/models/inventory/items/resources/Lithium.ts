import { Resource, InventoryItemDefinition, getItemIconById } from '@/models/inventory';

export class Lithium extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'lithium',
      name: 'Lithium',
      iconPath: getItemIconById('lithium'),
      stackable: true,
      maxStackSize: 30,
      type: 'metal',
      consumable: false,
    });
  }
  public override getColor() {
    return '#b1f4d9';
  }
  public override getDescription() {
    return 'A small dose of trace metal recovered from Regolith. Craft batteries for a Powerpack or install one at a Power Pylon.';
  }
}
