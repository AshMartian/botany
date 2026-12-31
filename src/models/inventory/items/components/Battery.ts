import { Resource, InventoryItemDefinition, getItemIconById } from '@/models/inventory';

export class Battery extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'battery',
      name: 'Battery',
      iconPath: getItemIconById('battery'),
      stackable: true,
      maxStackSize: 24,
      type: 'component',
      consumable: false,
    });
  }
  public override getColor(): string {
    return '#76ebcb';
  }
  public override getCategory(): string {
    return 'Components';
  }
  public override getDescription(): string {
    return 'Rechargeable lithium battery. Combine 12 with aluminium and iron for one Powerpack module.';
  }
}
