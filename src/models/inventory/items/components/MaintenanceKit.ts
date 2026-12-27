import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export class MaintenanceKit extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'maintenance_kit',
      name: 'Maintenance Kit',
      iconPath: getItemIconById('maintenance_kit'),
      stackable: true,
      maxStackSize: 50,
      type: 'component',
      consumable: false,
    });
  }

  public override getColor(): string {
    return '#22e5ff';
  }

  public override getCategory(): string {
    return 'Components';
  }

  public override getRarity(): ResourceRarity {
    return ResourceRarity.Rare;
  }

  public override getDescription(): string {
    return 'Manufactured service parts. One kit restores 25 condition through a Service Depot or manual repair.';
  }
}
