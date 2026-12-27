import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export class Wire extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'wire',
      name: 'Wire',
      iconPath: getItemIconById('wire'),
      stackable: true,
      maxStackSize: 50,
      type: 'component',
      consumable: false,
    });
  }

  public override getColor(): string {
    return '#f59e0b';
  }

  public override getCategory(): string {
    return 'Components';
  }

  public override getRarity(): ResourceRarity {
    return ResourceRarity.Common;
  }

  public override getDescription(): string {
    return 'Conductive metallic cabling used to wire power generators, relays, and electronics.';
  }
}
