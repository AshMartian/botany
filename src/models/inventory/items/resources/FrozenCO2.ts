import { Resource } from '@/models/inventory/Resource';

export class FrozenCO2 extends Resource {
  constructor(quantity = 1) {
    super({
      id: 'frozen_co2',
      name: 'Frozen CO2',
      quantity,
      iconPath: '/resources/graphics/textures/items/frozen_co2.svg',
      type: 'resource',
      stackable: true,
      maxStackSize: 30,
      consumable: false,
    });
  }
  public override getColor() {
    return '#e5eadc';
  }
  public override getCategory() {
    return 'Polar Resources';
  }
  public override getDescription() {
    return '1 kg of dry ice in an insulated canister. Consumed as process coolant by the cryogenic wafer recipe. Contains no water.';
  }
}
