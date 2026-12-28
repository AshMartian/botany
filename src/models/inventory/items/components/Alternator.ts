import { Resource, InventoryItemDefinition, getItemIconById } from '@/models/inventory';

export class Alternator extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'alternator',
      name: 'Alternator',
      iconPath: getItemIconById('alternator'),
      stackable: true,
      maxStackSize: 10,
      type: 'component',
      consumable: false,
    });
  }
  public override getColor(): string {
    return '#aebfc9';
  }
  public override getCategory(): string {
    return 'Components';
  }
  public override getDescription(): string {
    return 'Aluminium generator housing and wired coils convert turbine rotation into electricity. A mechanical wind-power component requiring no silicon.';
  }
}
