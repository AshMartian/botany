import { AWAIT_NUTRIENTS, COMPOSTER, DOME, LAB, MAT, researchers, studies } from '@/models/biology/Biosphere';
import { validFlower } from '@/models/biology/FlowerGenes';
import { useInventoryStore } from './inventoryStore';
import { useBuildingStore } from './buildingStore';
import { useProductionStore } from './productionStore';
import { useColonyStore } from './colonyStore';
import { useMaterialStore } from './materialStore';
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
  // Both feeding and replacing a lost starter use the same Soil supply chain.
  // Follow the next actionable transfer, including a loaded cycle in progress.
  const recyclers = enabled(COMPOSTER);
  const ready = recyclers.find((s) => units[s.id]?.stock.soil);
  const reclaim = (): Pick<
    QuestObjective,
    'detail' | 'inspectId' | 'section' | 'cue' | 'blueprintId'
  > => {
    if (ready)
      return {
        inspectId: ready.id,
        section: 'biology-panel',
        cue: 'soil',
        detail: 'Take 1 Soil from the Soil Reclaimer.',
      };
    const recycler = recyclers.find((s) => units[s.id]?.stock.regolith) ?? recyclers[0];
    if (!recycler) {
      const paused = sites.find((s) => s.blueprintId === COMPOSTER && crew.disabled[s.id]);
      return paused
        ? {
            inspectId: paused.id,
            section: 'widget-status-banner',
            cue: 'enable',
            detail: 'Resume the Soil Reclaimer to make Soil.',
          }
        : {
            blueprintId: COMPOSTER,
            detail:
              'Build a Soil Reclaimer. Supply 2 kW, Regolith and Biomass or habitat waste.',
          };
    }
    const loaded = !!units[recycler.id]?.stock.regolith;
    const stock = units[recycler.id]?.stock;
    const waiting = units[recycler.id]?.status === AWAIT_NUTRIENTS;
    const needsFeed = !stock?.nutrients && !stock?.biomass && (waiting || (bio?.waste ?? 0) < 1);
    const feed = has('nutrients') ? 'nutrients' : has('biomass') ? 'biomass' : undefined;
    return {
      inspectId: recycler.id,
      section: 'biology-panel',
      cue: !loaded && has('regolith')
        ? 'regolith'
        : loaded && powered && needsFeed ? feed : undefined,
      detail: !loaded
        ? has('regolith')
          ? 'Load 1 Regolith into the Soil Reclaimer.'
          : 'Gather 1 Regolith for the Soil Reclaimer.'
        : !powered
          ? 'Restore full power for the Soil Reclaimer.'
          : needsFeed
            ? feed === 'nutrients'
              ? 'Load nutrients for double soil.'
              : feed === 'biomass'
                ? 'Load 1 Biomass into the Soil Reclaimer.'
                : waiting
                  ? 'Supply nutrients or pause the nutrient belt for habitat waste.'
                  : 'Collect Biomass from a soy harvest or wait for habitat waste.'
            : 'Take 1 Soil after 8 powered seconds.',
    };
  };
  const sample = (
    item: 'mycelium_culture' | 'dome_spore',
    name: string,
    learned: boolean
  ): QuestObjective => {
    const holder = labs.find((s) => units[s.id]?.stock[item]);
    const stocked = labs.find((s) => units[s.id]?.stock.soil);
    const complete = learned || spliced || useMaterialStore().count(item) > 0;
    const unlocked = research >= (item === 'mycelium_culture' ? culture : spore);
    const needsSoil = !complete && unlocked && lab && !holder && !stocked && !has('soil');
    return {
      id: 'take-' + item,
      title: 'Collect the ' + name,
      ...(needsSoil
        ? reclaim()
        : {
            inspectId: holder?.id ?? stocked?.id ?? lab,
            section: 'biology-panel',
            cue: item,
            detail:
              holder || !unlocked
                ? 'Collect the free starter in the Research Center. Keep a pack slot open.'
                : labIssue || 'Grow a replacement in the Research Center with 1 Soil.',
          }),
      complete,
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
  const feed = (id?: string): Partial<QuestObjective> => {
    if (!id) return {};
    const stock = units[id]?.stock;
    if ((bio?.beds[id]?.nutrients ?? 0) > 0 || stock?.soil || stock?.water) return {};
    if (has('soil') || has('water'))
      return {
        cue: has('soil') ? 'feed-soil' : 'feed-water',
        detail: has('soil')
          ? 'Feed 1 Soil for 90 nutrients.'
          : 'Feed 1 bottled Water for 36 nutrients.',
      };
    if (ready) return reclaim();
    const tanks = enabled('water_tank_01');
    const stored = (id: string) => crew.stored[id] ?? 0;
    const tank = tanks.find((s) => stored(s.id) >= 1);
    const litres = tanks.reduce((total, s) => total + stored(s.id), 0);
    if (tank && litres >= 2 * crew.settlers + 1)
      return {
        inspectId: tank.id,
        section: 'utility-panel',
        cue: 'bottle',
        detail: 'Bottle 1 L for the planting. Keep 2 L per resident in reserve.',
      };
    return { inspectId: undefined, section: undefined, cue: undefined, ...reclaim() };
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
        : 'Bottle 4 L from a tank, keeping 2 L per resident. Craft 2 Silicon Wafers in one batch. The center needs 5 kW and a rested resident.',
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
      cue: harvest ? 'harvest' : undefined,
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
        'Open the Seed workbench and choose Splice seeds. Both packets from one harvest work. They become one new seed in your pack.',
      complete: spliced,
    },
  ];
}
