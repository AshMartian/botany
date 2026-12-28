import { COMPOSTER, DOME, LAB, MAT, researchers, studies } from '@/models/biology/Biosphere';
import { validFlower } from '@/models/biology/FlowerGenes';
import { useInventoryStore } from './inventoryStore';
import { useBuildingStore } from './buildingStore';
import { useProductionStore } from './productionStore';
import { useColonyStore } from './colonyStore';
import { useMachineStore } from './machineStore';
import type { QuestObjective } from './questStore';

/** Use the simulation's own study thresholds. A harvested sample can be
 * spent between guide visits, so later field evidence also counts. */
export function livingObjectives(): QuestObjective[] {
  const colony = useColonyStore(),
    crew = colony.data;
  const { biology: bio, units } = useProductionStore().data;
  const pack = useInventoryStore().items;
  const has = (item: string) => pack.some((i) => i.id === item && i.quantity > 0);
  const sites = useBuildingStore().placedBuildings;
  const enabled = (type: string) =>
    sites.filter((s) => s.blueprintId === type && !crew.disabled[s.id]);
  const labs = enabled(LAB);
  const lab = labs.slice().sort((a, b) => a.id.localeCompare(b.id))[0]?.id;
  const research = bio?.research ?? 0;
  const [culture, spore, trees, moths] = studies.map((s) => s.work);
  const spliced =
    !!bio?.spliced || Object.values(bio?.botany?.species ?? {}).some((s) => s.source === 'lab');
  const packets = pack.filter(
    (i) =>
      i.id === 'flower_seed' &&
      i.quantity === 1 &&
      !!i.stackId &&
      i.stackable === false &&
      i.maxStackSize === 1 &&
      validFlower(i.flower)
  ).length;
  const staffed = researchers(crew).length > 0;
  const grid = useMachineStore().powerGridStats;
  const powered = grid.totalGenerationKw > 0 && grid.efficiency >= 1;
  const labIssue = !powered
    ? 'Restore full power. Add a Solar Array or pause unused equipment.'
    : !staffed
      ? 'A rested, housed resident runs the lab. Check food and water, then wait for their shift.'
      : lab && units[lab]?.status?.startsWith('Free one slot')
        ? 'Clear one lab buffer slot for the starter sample.'
        : '';
  const researchTask = (
    id: string,
    title: string,
    end: number,
    detail: string
  ): QuestObjective => ({
    id,
    title,
    detail: labIssue || detail,
    inspectId: lab,
    section: 'biology-panel',
    progress: [Math.min(research, end), end, 'research'],
    complete: research >= end || spliced,
  });
  const sample = (
    item: 'mycelium_culture' | 'dome_spore',
    name: string,
    learned: boolean
  ): QuestObjective => {
    const holder = labs.find((s) => units[s.id]?.stock[item]);
    return {
      id: 'take-' + item,
      title: 'Collect the ' + name,
      inspectId: holder?.id ?? lab,
      section: 'biology-panel',
      cue: item,
      detail: holder
        ? 'Collect the free starter in the Research Center. Keep a pack slot open.'
        : 'Grow a replacement in the lab with 1 Soil. Load Regolith into a Soil Reclaimer to make Soil.',
      complete: has(item) || learned || spliced,
    };
  };
  const bed = enabled(MAT).sort(
    (a, b) => (bio?.patches[b.id]?.quality ?? 0) - (bio?.patches[a.id]?.quality ?? 0)
  )[0]?.id;
  const quality = Math.max(0, ...Object.values(bio?.patches ?? {}).map((p) => p.quality));
  const domes = enabled(DOME).filter((s) => bio?.beds[s.id]?.health !== 0);
  const best = domes.sort(
    (a, b) =>
      (bio?.beds[b.id]?.forest ?? 0) - (bio?.beds[a.id]?.forest ?? 0) ||
      (bio?.beds[b.id]?.growth ?? 0) - (bio?.beds[a.id]?.growth ?? 0)
  )[0]?.id;
  const dome = bio?.beds[best];
  const harvest = domes.find((s) => bio?.beds[s.id]?.flowers?.some((f) => f.growth === 1))?.id;
  const reclaimed = enabled(COMPOSTER).find((s) => units[s.id]?.stock.soil)?.id;
  const feed = (id: string) => {
    const stock = units[id]?.stock;
    if ((bio?.beds[id]?.nutrients ?? 0) > 0 || stock?.soil || stock?.water) return {};
    if (has('soil') || has('water'))
      return {
        cue: has('soil') ? 'feed-soil' : 'feed-water',
        detail: 'Feed 1 Soil (90 s) or 1 bottled Water (36 s). Keep nutrients above zero.',
      };
    if (reclaimed)
      return {
        inspectId: reclaimed,
        cue: 'soil',
        detail: 'Take 1 Soil from the reclaimer, then feed it to the planting.',
      };
    const recycler = enabled(COMPOSTER)[0]?.id;
    if (recycler)
      return {
        inspectId: recycler,
        cue: 'regolith',
        detail: 'Load 1 Regolith. Resident waste and 8 powered seconds produce 1 Soil.',
      };
    const tank = enabled('water_tank_01').find((s) => (crew.stored[s.id] ?? 0) > 2 * crew.settlers);
    if (tank)
      return {
        inspectId: tank.id,
        section: 'utility-panel',
        cue: 'bottle',
        detail: 'Bottle 1 L from the tank for the planting. Keep 2 L per resident in reserve.',
      };
    return {
      inspectId: undefined,
      section: undefined,
      blueprintId: COMPOSTER,
      detail: 'Build a Soil Reclaimer. It combines Regolith and resident waste for plant food.',
    };
  };
  const pastBed = research > culture || quality >= 0.35 || spliced;
  const pastDome = (research > spore && (!!best || (research >= moths && packets >= 2))) || spliced;
  const paused = sites.find((s) => s.blueprintId === LAB && crew.disabled[s.id]);
  const forestReady = research > trees || (dome?.forest ?? 0) >= 0.5 || spliced;
  const percent = (n = 0) => Math.floor(n * 100 + 1e-6);
  return [
    {
      id: 'lab',
      title: 'Open a Biological Research Center',
      detail: paused
        ? 'Turn the center back on to resume research.'
        : 'Build the center and cover its 5 kW draw. A housed resident starts work automatically.',
      inspectId: paused?.id,
      section: 'widget-status-banner',
      cue: 'enable',
      blueprintId: LAB,
      complete: !!lab || spliced,
    },
    researchTask(
      'mycelium-study',
      'Research surface mycelium',
      culture,
      'Keep the center staffed and powered. One point per second earns your first culture.'
    ),
    sample('mycelium_culture', 'mycelium culture', !!bed || pastBed),
    {
      id: 'plant-bed',
      title: 'Plant a Mycelium Bed',
      detail: 'Use the culture on clear ground. Leave room for a dome beside the spreading bed.',
      blueprintId: MAT,
      complete: !!bed || pastBed,
    },
    {
      id: 'soil-quality',
      title: 'Grow the bed to 35% quality',
      inspectId: bed,
      section: 'biology-panel',
      detail: 'Follow the growing threads. At 35% the lab resumes research.',
      progress: [Math.min(35, percent(quality)), 35, '%'],
      ...feed(bed),
      complete: pastBed,
    },
    researchTask(
      'spore-study',
      'Research vault spores',
      spore,
      'Let the lab study the established bed and produce a Dome Spore.'
    ),
    sample('dome_spore', 'dome spore', !!best || pastDome),
    {
      id: 'plant-dome',
      title: 'Plant a Living Spore Dome',
      detail: 'Place your spore on fertile ground with a clear 12 m radius.',
      blueprintId: DOME,
      complete: !!best || pastDome,
    },
    {
      id: 'canopy',
      title: 'Grow the dome to 50%',
      inspectId: best,
      section: 'biology-panel',
      detail: 'The shelter grows on its own. At half size, forest research can begin.',
      progress: [Math.min(50, percent(dome?.growth)), 50, '%'],
      complete: pastDome || (dome?.growth ?? 0) >= 0.5,
    },
    researchTask(
      'forest-study',
      'Study forest succession',
      trees,
      'Keep the lab running. Canopy growth begins at 72% dome growth and 70 research.'
    ),
    {
      id: 'forest',
      title: 'Grow a forest to 50%',
      inspectId: best,
      section: 'biology-panel',
      detail: 'The canopy grows from 72% dome growth. Feed Soil or Water to speed it up.',
      progress: [Math.min(50, percent(dome?.forest)), 50, '%'],
      ...feed(best),
      complete: forestReady,
    },
    researchTask(
      'pollinators',
      'Unlock seed splicing',
      moths,
      'Complete Lantern moths research to open the Seed workbench.'
    ),
    {
      id: 'seeds',
      title: 'Harvest two seed packets',
      inspectId: harvest ?? best,
      section: 'biology-panel',
      cue: 'harvest',
      detail:
        'Choose Garden → Flower beds. Harvest a mature flower with two free pack slots. Keep feeding the dome while it grows.',
      ...(!harvest ? feed(best) : {}),
      progress: [Math.min(2, packets), 2, 'seeds'],
      complete: packets >= 2 || spliced,
    },
    {
      id: 'splice',
      title: 'Splice your first plant',
      inspectId: lab,
      section: 'seed-workbench',
      cue: 'splice',
      detail:
        labIssue ||
        'Choose two different packets in the Seed workbench. Splice seeds consumes both and puts the child in your pack. New species earn Bio XP.',
      complete: spliced,
    },
  ];
}
