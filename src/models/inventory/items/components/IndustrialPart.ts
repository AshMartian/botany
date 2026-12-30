import { Resource } from '../../Resource';
import { getItemIconById } from '../../ItemIconRegistry';

/** Single source for stack identity, saved display name and component help. */
const industrialParts = {
  alloy_frame: {
    name: 'Alloy Frame',
    description: 'A pressed chassis for furniture and air exchange racks.',
  },
  fiber_roll: {
    name: 'Fiber Roll',
    description:
      'Woven mineral fiber for upholstery and filtration. Queue a batch in an automated Replicator.',
  },
  exchange_membrane: {
    name: 'Exchange Membrane',
    description: 'Layered gas separator made in an Industrial Factory assembly cell.',
  },
} as const;
export type IndustrialPartId = keyof typeof industrialParts;

export function isIndustrialPart(id: string): id is IndustrialPartId {
  return Object.hasOwn(industrialParts, id);
}

export class IndustrialPart extends Resource {
  constructor(
    private readonly part: IndustrialPartId,
    quantity = 1
  ) {
    super({
      id: part,
      name: industrialParts[part].name,
      quantity,
      iconPath: getItemIconById(part),
      stackable: true,
      maxStackSize: 50,
      type: 'component',
      consumable: false,
    });
  }

  override getDescription() {
    return industrialParts[this.part].description;
  }
  override getCategory() {
    return 'Components';
  }
}
