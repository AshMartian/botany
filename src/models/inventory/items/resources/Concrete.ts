import { Resource, getItemIconById } from '@/models/inventory';

export class Concrete extends Resource {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'concrete',
      name: 'Concrete',
      iconPath: getItemIconById('concrete'),
      stackable: true,
      maxStackSize: 24,
      type: 'mineral',
    });
  }

  public override getColor() {
    return '#a3a3a0';
  }

  public override getDescription() {
    return 'Water-bound regolith mix for casting reinforced foundations. Covers 16 m² per unit.';
  }
}
