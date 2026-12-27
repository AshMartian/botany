import { InventoryItem } from './InventoryItem';
/** Each non-stackable scout keeps one owned stack identity through every mission. */
export class SurveyScout extends InventoryItem {
  constructor(quantity=1) {
    super({id:'survey_scout',name:'Survey Scout',quantity,stackable:false,maxStackSize:1,
      iconPath:'/resources/graphics/textures/items/survey_scout.svg'});
  }
  getDescription(){return 'Reusable battery-powered survey drone. Equip a Survey Controller to launch, recall or recharge this scout. Initial battery 100%. Missions reserve the return trip.'}
  getCategory(){return 'Equipment'}
}
