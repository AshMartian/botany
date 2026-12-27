import { InventoryItem } from './InventoryItem';
import { equipment, type EquipmentId } from './Equipment';
import { getItemIconById } from './ItemIconRegistry';

// Stateless item definition. The owned stack handles selection and persistence,
// and the target interaction validates, pays for and performs each action.
export class Tool extends InventoryItem {
  constructor(
    public readonly gear: EquipmentId,
    quantity = 1
  ) {
    super({
      id: gear,
      name: equipment[gear].name,
      iconPath: getItemIconById(gear),
      quantity,
      stackable: false,
      maxStackSize: 1,
    });
  }
  override getDescription() {
    return equipment[this.gear].description;
  }
  getCategory() {
    return equipment[this.gear].slot === 'hand' ? 'Tools' : 'Equipment';
  }
}
