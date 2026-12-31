import { Resource, InventoryItemDefinition, getItemIconById } from '@/models/inventory';

export class Aluminium extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'aluminium',
      name: 'Aluminium',
      iconPath: getItemIconById('aluminium'),
      stackable: true,
      maxStackSize: 30,
      type: 'metal',
      consumable: false,
    });
  }
  public override getColor(): string {
    return '#cbd7df';
  }
  public override getDescription(): string {
    return 'Light structural metal for mechanical alternators. Collect pale surface deposits or recover it from 8 regolith at the Refinery without silicon or water.';
  }
}
