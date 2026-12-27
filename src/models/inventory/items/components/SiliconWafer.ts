import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export class SiliconWafer extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'silicon_wafer',
      name: 'Silicon Wafer',
      iconPath: getItemIconById('silicon_wafer'),
      stackable: true,
      maxStackSize: 30,
      type: 'component',
      consumable: false,
    });
  }

  public override getColor(): string {
    return '#60a5fa';
  }

  public override getCategory(): string {
    return 'Components';
  }

  public override getRarity(): ResourceRarity {
    return ResourceRarity.Uncommon;
  }

  public override getDescription(): string {
    return 'Precision-sliced semiconductor substrate for photovoltaic cells and power cores.';
  }
}
