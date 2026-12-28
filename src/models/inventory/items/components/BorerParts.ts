import { Resource, ResourceRarity } from '../../Resource';
import { getItemIconById } from '../../ItemIconRegistry';
import { BORER_KIT, borerParts, type BorerPartId } from '../../../machines/BorerCrafting';

function component(id: BorerPartId) {
  const part = borerParts[id];
  return class extends Resource {
    constructor(quantity = 1) {
      super({
        id,
        name: part.name,
        quantity,
        iconPath: getItemIconById(id),
        type: 'component',
        stackable: id !== BORER_KIT,
        maxStackSize: id === BORER_KIT ? 1 : 20,
      });
    }
    override getCategory() {
      return 'Components';
    }
    override getRarity() {
      return id === BORER_KIT ? ResourceRarity.Legendary : ResourceRarity.Epic;
    }
    override getDescription() {
      return part.description;
    }
  };
}
export const borerItems = {
  cutter_disc: component('cutter_disc'),
  crawler_drive: component('crawler_drive'),
  guidance_array: component('guidance_array'),
  [BORER_KIT]: component(BORER_KIT),
};
export const CutterDisc = borerItems.cutter_disc;
export const CrawlerDrive = borerItems.crawler_drive;
export const GuidanceArray = borerItems.guidance_array;
export const TunnelBorerKit = borerItems.borer_kit;
