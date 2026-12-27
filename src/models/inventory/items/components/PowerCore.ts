import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export class PowerCore extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'power_core',
      name: 'Power Core',
      iconPath: getItemIconById('power_core'),
      stackable: true,
      maxStackSize: 10,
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
    return 'Regulated solid-state generator core that stabilizes high-output colony power systems.';
  }
}
