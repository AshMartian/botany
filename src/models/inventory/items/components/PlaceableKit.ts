import {
  Resource,
  InventoryItemDefinition,
  ResourceRarity,
  getItemIconById,
} from '@/models/inventory';

export interface PlaceableKitOptions {
  id: string;
  name: string;
  placeableBlueprintId: string;
  description?: string;
  iconPath?: string;
  quantity?: number;
  maxStackSize?: number;
}

export class PlaceableKit extends Resource implements InventoryItemDefinition {
  private kitDescription: string;

  constructor(optionsOrQuantity: PlaceableKitOptions | number = 1) {
    const options: PlaceableKitOptions =
      typeof optionsOrQuantity === 'number'
        ? {
            id: 'placeable_kit',
            name: 'Structure Kit',
            placeableBlueprintId: '',
            quantity: optionsOrQuantity,
          }
        : optionsOrQuantity;

    super({
      quantity: options.quantity ?? 1,
      id: options.id,
      name: options.name,
      iconPath: options.iconPath ?? getItemIconById(options.id),
      stackable: true,
      maxStackSize: options.maxStackSize ?? 5,
      type: 'kit',
      consumable: false,
      placeableBlueprintId: options.placeableBlueprintId || undefined,
    });

    this.kitDescription =
      options.description ??
      `Prefabricated ${options.name} ready to deploy directly from your inventory.`;
  }

  public override getColor(): string {
    return '#22e5ff';
  }

  public override getCategory(): string {
    return 'Structure Kits';
  }

  public override getRarity(): ResourceRarity {
    return ResourceRarity.Rare;
  }

  public override getDescription(): string {
    return this.kitDescription;
  }
}

export class SolarArrayKit extends PlaceableKit {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'solar_array_kit',
      name: 'Solar Array Kit',
      placeableBlueprintId: 'solar_array_01',
      iconPath: getItemIconById('solar_array_kit'),
      maxStackSize: 5,
      description:
        'Prefabricated Solar Array kit (12 kW). Select in inventory and click Build / Place to deploy.',
    });
  }
}

export class WindTurbineKit extends PlaceableKit {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'wind_turbine_kit',
      name: 'Wind Turbine Kit',
      placeableBlueprintId: 'wind_turbine_01',
      iconPath: getItemIconById('wind_turbine_kit'),
      maxStackSize: 5,
      description:
        'Prefabricated Wind Turbine kit (18 kW). Select in inventory and click Build / Place to deploy.',
    });
  }
}

export class PowerPylonKit extends PlaceableKit {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'power_pylon_kit',
      name: 'Power Pylon Kit',
      placeableBlueprintId: 'power_pylon_01',
      iconPath: getItemIconById('power_pylon_kit'),
      maxStackSize: 5,
      description:
        'Prefabricated Power Pylon relay kit (24m radius). Select in inventory and click Build / Place to deploy.',
    });
  }
}

export class ReplicatorKit extends PlaceableKit {
  constructor(quantity = 1) {
    super({
      quantity,
      id: 'replicator_kit',
      name: 'Replicator Kit',
      placeableBlueprintId: 'replicator_01',
      iconPath: getItemIconById('replicator_kit'),
      maxStackSize: 5,
      description:
        'Prefabricated Replicator fabrication station kit. Select in inventory and click Build / Place to deploy.',
    });
  }
}
