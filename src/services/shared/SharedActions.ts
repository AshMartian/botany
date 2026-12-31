import type { PiniaPluginContext } from 'pinia';
import { withSharedMutation } from './SharedClient';
import { sharedActive } from './WorldScope';

const explicit: Record<string, Set<string>> = {
  'survey-tool': new Set(['craftScanner', 'equipScanner', 'scan', 'launch', 'recall', 'recharge']),
  inventory: new Set(['equipItem', 'splitStack', 'addSplitStack', 'useItem']),
  building: new Set([
    'confirmPlacement',
    'confirmWorksite',
    'relocate',
    'removeBuilding',
    'craftRecipe',
    'upgradeStructure',
    'setFurniturePricing',
    'refurnish',
    'remodel',
    'applyHistory',
    'completePipeSplice',
    'finishPipeSplice',
    'saveFinishedSite',
    'saveIrrigation',
    'spreadDomes',
  ]),
  terrain: new Set([
    'mineResourceNode',
    'updateResourceNode',
    'ensureAluminium',
    'updateVertexData',
    'pinTerrainBase',
    'updateVerticesBatch',
    'updateSplatBatch',
    'clearChunkData',
  ]),
  colony: new Set(['ventCoolant', 'earn', 'upgrade', 'setRoute', 'deliver', 'unload', 'dig']),
  machine: new Set(['feedMoss', 'toggleMachineEnabled', 'executeAction', 'runMachineAction']),
};
// These stores expose commands plus a small set of synchronous queries/drafts.
// Keep the exclusions explicit: new durable verbs must not silently escape the save boundary.
const commandQueries: Record<string, Set<string>> = {
  production: new Set(['site', 'canDismantle', 'supplyPlan', 'worksitePlan', 'surveyOre', 'tick']),
  sitePlan: new Set(['open', 'quoteConveyor']),
  utilities: new Set(['tank', 'applyCredits']),
  recovery: new Set(['quote', 'blocked']),
  materials: new Set([
    'spatialOrigin',
    'center',
    'sources',
    'accessSnapshot',
    'count',
    'preview',
    'canFund',
  ]),
};
/** Persistent commands are gated; drafts, camera, selection and getters stay synchronous. */
export function sharedActionPlugin({ store }: PiniaPluginContext) {
  if (!sharedActive()) return;
  for (const name of Object.keys(store)) {
    const original = (store as any)[name];
    if (typeof original !== 'function' || /^[$_]/.test(name)) continue;
    const queries = commandQueries[store.$id];
    const persistent = explicit[store.$id]?.has(name) || (queries && !queries.has(name));
    if (!persistent) continue;
    (store as any)[name] = (...args: unknown[]) => {
      return withSharedMutation(async () => original.apply(store, args));
    };
  }
}
