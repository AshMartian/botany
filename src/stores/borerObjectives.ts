import { BORE_TRAINING } from '@/models/machines/Borer';
import {
  borerParts,
  BORER_KIT,
  BORER_LEVEL,
  type BorerPartId,
} from '@/models/machines/BorerCrafting';
import type { ProductionSite, ProductionState } from '@/models/machines/Production';
import type { QuestObjective } from './questStore';

export function borerObjectives(
  sites: readonly ProductionSite[],
  production: ProductionState,
  level: number
): QuestObjective[] {
  const { units, completed } = production;
  const workshop = 'industrial_factory_01';
  const plants = sites.filter((site) => site.blueprintId === workshop && site.factoryLayout === 1);
  const connected = plants.find((site) => units[site.id]?.meter?.connected);
  const factory = {
    blueprintId: workshop,
    inspectId: (connected ?? plants[0])?.id,
    section: 'factory-bays',
  };
  const docks = sites.filter((site) => site.blueprintId === 'excavator_01');
  const rigs = docks.flatMap(({ id }) => {
    const borer = units[id]?.borer;
    return borer ? [{ id, borer }] : [];
  });
  const dock = {
    blueprintId: 'excavator_01',
    inspectId: (rigs[0] ?? docks[0])?.id,
    section: 'borer-panel',
  };
  const project = { optional: true, chapter: 'tunnel-boring' } as const;
  const kit = borerParts[BORER_KIT];
  // Count actual finished batches. The discs and drives may already be on
  // belts or consumed by the final assembly when the journal next refreshes.
  function manufacture(
    id: BorerPartId,
    title: string,
    detail: string,
    amount: number,
    label: string
  ): QuestObjective {
    const { recipe, level } = borerParts[id];
    const count = completed[recipe] ?? 0;
    return {
      ...project,
      ...factory,
      id: id === BORER_KIT ? 'borer-kit' : 'borer-' + id.replace('_', '-'),
      title,
      detail: 'TBM-1 · Level ' + level + '. ' + detail,
      recipeId: recipe,
      recipeBatches: Math.max(1, amount - count),
      progress: [Math.min(count, amount), amount, label],
      complete: count >= amount,
    };
  }
  const firstLevel = borerParts.cutter_disc.level;
  const manual = Math.max(0, ...rigs.map(({ borer }) => borer.driven));
  return [
    {
      ...project,
      ...factory,
      id: 'borer-workshop',
      title: 'Wire a TBM-1 workshop',
      detail: `Reach level ${firstLevel} and connect a machine-bay Industrial Factory to a generator by wire. Turn in completed quests for XP. Start fabricating parts as each level unlocks, or use the TBM-1 line in an empty factory at level ${BORER_LEVEL}.`,
      progress: [Number(level >= firstLevel) + Number(!!connected), 2, 'requirements'],
      complete: !!connected && level >= firstLevel,
    },
    manufacture(
      'cutter_disc',
      'Forge the cutter head',
      'Load Iron, Silicon and Water into factory stock. Queue eight Cutter Discs in a component press. Each disc cools in one powered batch.',
      kit.inputs['Cutter Disc'],
      'discs'
    ),
    manufacture(
      'crawler_drive',
      'Build the tracked drive',
      'Make Power Cores and Wire at Terr-B. Add them to factory stock with Iron. Queue a Crawler Drive in an assembly cell for each track.',
      kit.inputs['Crawler Drive'],
      'drives'
    ),
    manufacture(
      'guidance_array',
      'Calibrate underground navigation',
      'Bring Silicon Wafers, Power Cores and Wire to the factory. Calibrate one Guidance Array in an assembly cell.',
      kit.inputs['Guidance Array'],
      'array'
    ),
    manufacture(
      BORER_KIT,
      'Assemble the TBM-1',
      'Feed the discs, drives and array into an assembly cell by belt or from factory stock. Add Iron and Maintenance Kits, then queue the Tunnel Borer Kit. Collect the finished kit into your pack.',
      1,
      'kit'
    ),
    {
      ...project,
      ...dock,
      id: 'borer-drive',
      title: 'Cut a tunnel entrance',
      detail: `Collect the Tunnel Borer Kit from factory stock. Aim a powered Terr-C toward a hillside and install the TBM-1. Drive forward with W for ${BORE_TRAINING} cuts. Steer with A/D and pitch the head up with R or down with F. Space stops, S reverses and Esc exits.`,
      progress: [Math.min(manual, BORE_TRAINING), BORE_TRAINING, 'manual cuts'],
      complete: manual >= BORE_TRAINING,
    },
    {
      ...project,
      ...dock,
      id: 'borer-auto',
      title: 'Guide the TBM-1 to ore',
      detail:
        'Survey a vein with the Portable Scanner. Choose it at Terr-C and press T in the cab for automatic guidance. Complete an automatic cut and recover ore with the same TBM-1.',
      complete: rigs.some(({ borer }) => borer.strokes > borer.driven && borer.extracted > 0),
    },
    {
      ...project,
      ...dock,
      id: 'borer-freight',
      title: 'Ship the first tunnel load',
      detail:
        'At Terr-C choose a parked Terr-D and a Storage Zone within 80 m. Select Follow TBM-1. Leave the tunnel route clear and keep the rover charged. The delivery counts when ore from the TBM-1 reaches the receiver.',
      complete: rigs.some(({ borer }) => borer.delivered > 0),
    },
  ];
}
