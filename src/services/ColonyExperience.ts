import { gameSaves } from './GameSaves';
import { gainExperience } from '@/services/Experience';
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
  const client = gameSaves(),
    buildings = useBuildingStore(),
    production = useProductionStore(),
    colony = useColonyStore();
  subscriptions.get(colony)?.();
  const earn = (source: string, amount = 1) => gainExperience({ source, amount }, colony);
  // A corrected build keeps earned XP. Offset the next placement by the
  // refunded points, so replacing a tier 1 site with tier 3 earns the difference.
  function constructionCredit(blueprintId: string, action: 'build' | 'undo' | 'redo') {
    const reward = buildingExperience(BuildRegistry.getById(blueprintId));
    return colony.edit((d) => {
      const records = d.deliveryRecords;
      // Older saves counted refunds at the original flat rate of two points.
      const credit = records['refunded-build-xp'] ?? 2 * (records['refunded-build'] ?? 0);
      delete records['refunded-build'];
      const remaining = action === 'undo' ? credit + reward : Math.max(0, credit - reward);
      if (remaining) records['refunded-build-xp'] = remaining;
      else delete records['refunded-build-xp'];
      const points = action === 'build' ? Math.max(0, reward - credit) : 0;
      d.xp += points;
    });
  }
  // Register synchronously with Pinia, before any lock, animation or I/O.
  // Pinia calls after hooks synchronously. Their writes are queued before
  // the waiting flush can resume.
  function track(after: (cb: () => void) => void, onError: (cb: () => void) => void) {
    const finish = client.trackAction();
    after(finish);
    onError(finish);
  }
  const stops = [
    buildings.$onAction(({ name, args, after, onError }) => {
      track(after, onError);
      if (name === 'confirmPlacement' && !buildings.worldBuild?.moving) {
        const blueprint = buildings.selectedBlueprintId ?? '';
        after((ok) => {
          if (client !== gameSaves()) return;
          if (!ok) return;
          const award = () => {
            if (client === gameSaves()) void constructionCredit(blueprint, 'build');
          };
          if (args[3]) args[3].afterCommit(award);
          else award();
        });
      }
      if (name === 'applyHistory') {
        const redo = args[0];
        const stack = redo ? buildings.redoStack : buildings.undoStack;
        const entry = stack[stack.length - 1];
        if (entry && !entry.before && !entry.plan)
          after((result) => {
            if (client !== gameSaves()) return;
            if (result) constructionCredit(entry.after.blueprintId, redo ? 'redo' : 'undo');
          });
      }
      if (name === 'craftRecipe') {
        const reward = craftExperience(CraftingRegistry.getById(args[0]), args[1] ?? 1);
        after((result) => {
          if (client !== gameSaves()) return;
          if (result.success && reward) earn('craft.batch', reward);
        });
      }
      if (name === 'saveFinishedSite') {
        const id = args[0].id;
        const placed = () => buildings.placedBuildings.some((site) => site.id === id);
        if (!buildings.isPlacementPending && !placed())
          after(() => {
            if (client !== gameSaves()) return;
            if (placed()) colony.finishSite(args[0].blueprintId);
          });
      }
    }, true),
    useSitePlanStore().$onAction(({ name, args, after, onError }) => {
      track(after, onError);
      if (name === 'commitLine' && !args[1])
        after((ok) => {
          if (client !== gameSaves()) return;
          if (ok) earn('site.line', lineExperience(args[0].kind));
        });
    }, true),
    useSurveyToolStore().$onAction(({ name, after, onError }) => {
      track(after, onError);
      if (name === 'scan') {
        const survey = useSurveyToolStore(),
          mode = survey.mode;
        after((ok) => {
          if (client !== gameSaves()) return;
          if (ok) earn('survey.scan', surveyExperience(mode, survey.lastScanDiscovered));
        });
      } else if (name === 'launch')
        after((ok) => {
          if (client !== gameSaves()) return;
          if (ok) earn('survey.launch');
        });
    }, true),
    production.$onAction(({ name, args, after, onError }) => {
      track(after, onError);
      if (name === 'deliverWorksite') {
        const id = args[0];
        const order = workAt(production.data, id);
        if (!order) return;
        const key = 'build:' + ('line' in order ? order.line.kind : order.building.blueprintId);
        after((ok) => {
          if (client !== gameSaves()) return;
          if (!ok) return;
          const remaining = workAt(production.data, id);
          const count = stockSize(remaining?.delivered ?? order.required);
          colony.creditDelivery(key, count, !remaining);
        });
      } else if (name === 'loadSupply' || (name === 'transfer' && args[3] === 'deposit')) {
        const [id, items] =
          name === 'loadSupply' ? [args[1].id, Object.keys(args[1].load)] : [args[0], [args[1]]];
        after((ok) => {
          if (client !== gameSaves()) return;
          if (!ok) return;
          for (const item of items)
            colony.creditDelivery('load:' + item, production.data.units[id]?.stock[item] ?? 0);
        });
      } else if (name === 'installBay' || name === 'buildStarterLine') {
        const id = args[0];
        const key = factoryKey(id, name === 'installBay' ? `machine:${args[2]}` : 'starter-line');
        after((ok) => {
          if (client !== gameSaves()) return;
          if (!ok) return;
          const related =
            name === 'buildStarterLine'
              ? (production.data.units[id]?.bays ?? []).flatMap((bay) =>
                  bay ? [factoryKey(id, `machine:${bay.kind}`)] : []
                )
              : [];
          gainExperience(
            {
              source: `factory.${name}`,
              amount: activityExperience[name],
              once: { key, relatedKeys: related },
            },
            colony
          );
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
          if (client !== gameSaves()) return;
          if (ok)
            earn(`production.${name}`, activityExperience[name as keyof typeof activityExperience]);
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
