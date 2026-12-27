import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export class RotorBlade extends Resource implements InventoryItemDefinition {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'rotor_blade',
      name: 'Rotor Blade',
      iconPath: getItemIconById('rotor_blade'),
      stackable: true,
      maxStackSize: 20,
      type: 'component',
      consumable: false,
    });
  }

  public override getColor(): string {
    return '#cbd5e1';
  }

  public override getCategory(): string {
    return 'Components';
  }

  public override getRarity(): ResourceRarity {
    return ResourceRarity.Uncommon;
  }

  public override getDescription(): string {
    return 'Lightweight composite airfoil engineered to capture thin Martian atmospheric winds.';
  }
}
