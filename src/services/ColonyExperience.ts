import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { workAt } from '@/models/machines/Worksite';
import { stockSize } from '@/models/machines/Production';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import {
  activityExperience,
  buildingExperience,
  craftExperience,
  lineExperience,
  surveyExperience,
} from '@/models/ExperienceRewards';

// Subscribe to the commands shared by tablet, console and world controls.
// Only successful commits count. Loading a save, previews, edits, automatic
// ticks and moving a stack back and forth must not mint experience.
const subscriptions = new WeakMap<object, () => void>();
const factoryKey = (id: string, part: string) => `factory:${encodeURIComponent(id)}:${part}`;
export function startColonyExperience() {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    colony = useColonyStore();
  subscriptions.get(colony)?.();
  const earn = (points = 1) => colony.earn(points);
  function settleConstructionCredit(refund: boolean) {
    const records = { ...colony.data.deliveryRecords };
    const amount = records['refunded-build'] ?? 0;
    if (!refund && !amount) return false;
    if (!refund && amount === 1) delete records['refunded-build'];
    else records['refunded-build'] = amount + (refund ? 1 : -1);
    colony.savePatch({ deliveryRecords: records });
    return true;
  }
  const stops = [
    buildings.$onAction(({ name, args, after }) => {
      // Construction XP survives a correction. A refunded build has
      // already paid its award, even if its replacement follows a reload.
      if (name === 'confirmPlacement' && !buildings.worldBuild?.moving) {
        const blueprint = BuildRegistry.getById(buildings.selectedBlueprintId ?? '');
        after((ok) => {
          if (!ok) return;
          if (!settleConstructionCredit(false)) earn(buildingExperience(blueprint));
        });
      }
      if (name === 'applyHistory') {
        const redo = args[0];
        const stack = redo ? buildings.redoStack : buildings.undoStack;
        const entry = stack[stack.length - 1];
        if (entry && !entry.before && !entry.plan)
          after((result) => {
            if (result) settleConstructionCredit(!redo);
          });
      }
      if (name === 'craftRecipe') {
        const reward = craftExperience(CraftingRegistry.getById(args[0]), args[1] ?? 1);
        after((result) => {
          if (result.success && reward) earn(reward);
        });
      }
      if (name === 'saveFinishedSite') {
        const id = args[0].id;
        const placed = () => buildings.placedBuildings.some((site) => site.id === id);
        if (!buildings.isPlacementPending && !placed())
          after(() => {
            if (placed()) colony.finishSite(args[0].blueprintId);
          });
      }
    }, true),
    useSitePlanStore().$onAction(({ name, args, after }) => {
      if (name === 'commitLine' && !args[1])
        after((ok) => {
          if (ok) earn(lineExperience(args[0].kind));
        });
    }, true),
    useSurveyToolStore().$onAction(({ name, after }) => {
      if (name === 'scan') {
        const survey = useSurveyToolStore(),
          mode = survey.mode;
        after((ok) => {
          if (ok) earn(surveyExperience(mode, survey.lastScanDiscovered));
        });
      } else if (name === 'launch')
        after((ok) => {
          if (ok) earn();
        });
    }, true),
    production.$onAction(({ name, args, after }) => {
      if (name === 'deliverWorksite') {
        const id = args[0];
        const order = workAt(production.data, id);
        if (!order) return;
        const key = 'build:' + ('line' in order ? order.line.kind : order.building.blueprintId);
        after((ok) => {
          if (!ok) return;
          const remaining = workAt(production.data, id);
          const count = stockSize(remaining?.delivered ?? order.required);
          colony.creditDelivery(key, count, !remaining);
        });
      } else if (name === 'loadSupply' || (name === 'transfer' && args[3] === 'deposit')) {
        const [id, items] =
          name === 'loadSupply' ? [args[1].id, Object.keys(args[1].load)] : [args[0], [args[1]]];
        after((ok) => {
          if (!ok) return;
          for (const item of items)
            colony.creditDelivery('load:' + item, production.data.units[id]?.stock[item] ?? 0);
        });
      } else if (name === 'installBay' || name === 'buildStarterLine') {
        const id = args[0];
        const key = factoryKey(id, name === 'installBay' ? `machine:${args[2]}` : 'starter-line');
        after((ok) => {
          if (!ok) return;
          const related =
            name === 'buildStarterLine'
              ? (production.data.units[id]?.bays ?? []).flatMap((bay) =>
                  bay ? [factoryKey(id, `machine:${bay.kind}`)] : []
                )
              : [];
          colony.creditActivity(key, activityExperience[name], related);
        });
      } else if (
        name === 'repair' ||
        name === 'replaceBattery' ||
        name === 'expandFactory' ||
        name === 'collectCulture' ||
        name === 'spliceSeeds' ||
        name === 'studyFlowers' ||
        name === 'harvestFlower' ||
        name === 'plantFlower' ||
        (name === 'manageGarden' && args[1].kind !== 'crew') ||
        (name === 'managePlants' && !['spread', 'thin'].includes(args[1].kind))
      )
        after((ok) => {
          if (ok) earn(activityExperience[name as keyof typeof activityExperience]);
        });
    }, true),
  ];
  const stop = () => {
    stops.splice(0).forEach((unsubscribe) => unsubscribe());
    if (subscriptions.get(colony) === stop) subscriptions.delete(colony);
  };
  subscriptions.set(colony, stop);
  return stop;
}
