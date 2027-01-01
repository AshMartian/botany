import { PioneerInteractionHandler } from './interactionHandlers/PioneerInteractionHandler';
import { WorksiteInteractionHandler } from './interactionHandlers/WorksiteInteractionHandler';
import { VolumetricExcavationHandler } from './interactionHandlers/VolumetricExcavationHandler';
import { VolumeShovelHandler } from './interactionHandlers/VolumeShovelHandler';
import crosshairService from '@/services/CrosshairService';
import regolithCollector from '@/services/RegolithCollector';
import {
  MachineInteractionHandler,
  MachineQuickActionHandler,
  IndicatorPowerHandler,
} from '@/services/interactionHandlers/MachineInteractionHandler';
import { polarIceCollector } from './PolarIceCollector';

const machineInteractionHandler = new MachineInteractionHandler();
const indicatorPower = new IndicatorPowerHandler();
const machineQuickAction = new MachineQuickActionHandler();

export default class CrosshairInitService {
  static async init() {
    await crosshairService.init();
    crosshairService.registerInteractionHandler(new PioneerInteractionHandler());
    crosshairService.registerInteractionHandler(new VolumetricExcavationHandler());
    crosshairService.registerInteractionHandler(new VolumeShovelHandler());
    crosshairService.registerInteractionHandler(new WorksiteInteractionHandler());
    crosshairService.registerInteractionHandler(regolithCollector);
    crosshairService.registerInteractionHandler(polarIceCollector);
    crosshairService.registerInteractionHandler(machineInteractionHandler);
    crosshairService.registerInteractionHandler(machineQuickAction);
    crosshairService.registerInteractionHandler(indicatorPower);
  }
}
