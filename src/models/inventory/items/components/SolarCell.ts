import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export class SolarCell extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'solar_cell',
      name: 'Photovoltaic Cell',
      iconPath: getItemIconById('solar_cell'),
      stackable: true,
      maxStackSize: 20,
      type: 'component',
      consumable: false,
    });
  }

  public override getColor(): string {
    return '#38bdf8';
  }

  public override getCategory(): string {
    return 'Components';
  }

  public override getRarity(): ResourceRarity {
    return ResourceRarity.Uncommon;
  }

  public override getDescription(): string {
    return 'High-efficiency photovoltaic module that converts Martian sunlight into electrical current.';
  }
}
