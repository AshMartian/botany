import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { workAt } from '@/models/machines/Worksite';
import { stockSize } from '@/models/machines/Production';

// Subscribe to the commands shared by tablet, console and world controls.
// Only successful commits count. Loading a save, previews, edits, automatic
// ticks and moving a stack back and forth must not mint experience.
const subscriptions = new WeakMap<object, () => void>();
export function startColonyExperience() {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    colony = useColonyStore();
  subscriptions.get(colony)?.();
  const earn = (points = 1) => colony.earn(points);
  const stops = [
    buildings.$onAction(({ name, args, after }) => {
      if (name === 'confirmPlacement')
        after((ok) => {
          if (ok) earn(2);
        });
      if (name === 'craftRecipe')
        after((result) => {
          if (result.success) earn();
        });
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
          if (ok) earn();
        });
    }, true),
    useSurveyToolStore().$onAction(({ name, after }) => {
      if (name === 'scan' || name === 'launch')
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
      } else if (
        name === 'repair' ||
        name === 'replaceBattery' ||
        name === 'installBay' ||
        name === 'expandFactory' ||
        name === 'buildStarterLine' ||
        name === 'collectCulture' ||
        name === 'spliceSeeds' ||
        name === 'studyFlowers' ||
        name === 'harvestFlower' ||
        name === 'plantFlower' ||
        (name === 'manageGarden' && args[1].kind !== 'crew') ||
        (name === 'managePlants' && !['spread', 'thin'].includes(args[1].kind))
      )
        after((ok) => {
          if (ok) earn();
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
