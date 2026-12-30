import { recipeInputs } from '@/models/machines/Production';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import type { QuestObjective } from '@/stores/questStore';

// One voluntary hint at a time. Leave every action (including purchases)
// to the player and never take control of the cursor or the camera.
const inlet = '[data-testid="irrigation"] button[aria-label="Water inlet"]';
const route = '[aria-label="Hauler dispatch"] .actions button:not([aria-pressed]):enabled';
const cues: Record<string, string> = {
  enable: '[data-testid="building-inspector"] > footer button:enabled',
  food: inlet,
  biology: inlet,
  scanner: '.survey-journal > button',
  'mark-ore': '[data-testid^="ore-vein-"] button:enabled',
  dig: '[data-testid="excavator-resource-target"]',
  bottle: '[data-testid="water-bottle"]',
  excavation: '[data-testid="excavator-resource-target"]',
  splice: '.bench-toggle[aria-expanded="false"], .seed-bench .splice',
};
let stop: (() => void) | undefined;
export function pointTo(selectors: string[], order?: { siteId: string; finish: string }) {
  stop?.();
  if (typeof document === 'undefined' || !selectors.length) return;
  let highlighted: HTMLElement | undefined;
  let step = 0,
    tries = 0;
  function clear() {
    highlighted?.classList.remove('quest-focus');
    highlighted?.removeEventListener('click', advance);
    highlighted = undefined;
  }
  function advance() {
    const finished = order && highlighted?.matches(order.finish);
    clear();
    // A picker can be cancelled or changed with the keyboard. Re-evaluate
    // the visible choices until the player explicitly commits the order.
    if (!order) step++;
    tries = 0;
    if (finished || step === selectors.length) stop?.();
  }
  function locate() {
    if (!order && highlighted && !highlighted.isConnected) return stop?.();
    if (!order && highlighted?.getClientRects().length) return;
    let scope: ParentNode | null | undefined = document;
    if (order) {
      scope = document
        .getElementById('building-' + order.siteId + '-operate')
        ?.closest('[data-testid="building-inspector"]');
      // IconSelect teleports its listbox. Never point through a popup or
      // guide the player in a different machine's inspector.
      if (document.querySelector('.icon-select-popup')) {
        const trigger = scope?.querySelector('[role="combobox"][aria-expanded="true"]');
        const list = trigger?.getAttribute('aria-controls');
        scope = list ? document.getElementById(list)?.closest('.icon-select-popup') : null;
      }
    }
    // A saved inspector tab or an already-expanded panel can put the
    // player partway through a hint. Skip controls they have already opened.
    let node: HTMLElement | undefined;
    for (let i = selectors.length - 1; scope && i >= step; i--) {
      node = Array.from(scope.querySelectorAll<HTMLElement>(selectors[i])).find(
        (el) =>
          !el.closest('[inert], [hidden], [aria-hidden="true"], [aria-disabled="true"]') &&
          el.getClientRects().length
      );
      if (node) {
        if (!order) step = i;
        break;
      }
    }
    if (node && node === highlighted) return;
    clear();
    if (!node) {
      if (++tries > 175) stop?.();
      return;
    }
    tries = 0;
    highlighted = node;
    node.classList.add('quest-focus');
    requestAnimationFrame(() => {
      if (node && highlighted === node)
        node.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    });
    node.addEventListener('click', advance, { once: true });
  }
  const poll = setInterval(locate, 120);
  const timeout = setTimeout(() => stop?.(), 30000);
  stop = () => {
    clearInterval(poll);
    clearTimeout(timeout);
    clear();
    stop = undefined;
  };
}
export function pointToObjective(goal: QuestObjective) {
  if (!goal.inspectId)
    return pointTo([
      '[data-testid="world-place"]:enabled, [data-testid="world-plan"].primary:enabled',
    ]);
  if (goal.cue === 'harvest') {
    return pointTo([
      '[data-quest="garden"]',
      '.seed-beds > summary',
      '.seed-beds[open] .flowers button[aria-label^="Harvest"]:enabled',
    ]);
  }
  if (goal.section === 'queue') return pointTo([]);
  const key = goal.cue ?? goal.id;
  if (key === 'storage')
    return pointTo([
      '[data-testid="building-inspector"] [role="tab"][id$="-inventory"][aria-selected="false"]',
      '[data-testid="storage-transfer"] [aria-label="Transfer item"]',
      '[data-testid="storage-transfer"] [data-testid^="stock-pack-"]:enabled',
    ]);
  if (key === 'enable') return pointTo([cues.enable]);
  if (goal.blueprintId === 'refinery_01') {
    const recipe = goal.orderRecipe;
    const product = recipe && CraftingRegistry.getById(recipe)?.outputItemId;
    if (!recipe || !product) return pointTo([]);
    const panel = '[data-testid="refinery-panel"]';
    const button = 'button[aria-label="' + product[0].toUpperCase() + product.slice(1) + '"]';
    const selected = panel + ':has(' + button + '[aria-pressed="true"])';
    const auto = ' > .toggle:first-of-type > button:first-child';
    // Choose the requested product before enabling Auto, so a previous
    // product cannot start consuming the player's supplies.
    const ready =
      goal.cue === 'auto' ? selected + ':has(' + auto + '[aria-pressed="true"])' : selected;
    const feeds = Object.keys(recipeInputs(recipe)).map(
      (item) => ready + ' [data-resource="' + item + '"] button[aria-label^="Load "]:enabled'
    );
    return pointTo([
      panel + ' ' + button + '[aria-pressed="false"]',
      ...(goal.cue === 'auto' ? [selected + auto + '[aria-pressed="false"]:enabled'] : []),
      ...feeds,
    ]);
  }
  if (goal.orderRecipe) {
    const orders = '[data-testid="replicator-orders"]';
    const recipe = '[data-value="' + goal.orderRecipe + '"]';
    const draft = '[data-order-recipe="' + goal.orderRecipe + '"]';
    const queue = '[data-testid="queue-order"]';
    return pointTo(
      [
        'button[aria-label="Building task"]:not([data-value="orders"]):enabled',
        orders + ' button[aria-label="Automatic recipe"]:not(' + recipe + '):enabled',
        draft + ' .recipe-routes button[aria-label^="Load "]:enabled',
        draft + '[data-ready-to-start="true"] ' + queue + ':enabled',
        '.order-suggestion:enabled',
        orders + ' [data-testid="other-orders"][aria-expanded="false"]:enabled',
        orders + ' [data-testid="batch-orders"]:enabled',
        '[role="listbox"][aria-label="Building task"] [role="option"][data-value="orders"]',
        '[role="listbox"][aria-label="Automatic recipe"] [role="option"]' + recipe,
      ],
      { siteId: goal.inspectId, finish: queue }
    );
  }
  if (key === 'logistics' || key === 'ore-logistics')
    return pointTo([route, '.world ' + route, '.haul-editor button[aria-label="Pickup"]']);
  const selector = cues[key] ?? (goal.cue ? '[data-quest="' + key + '"]' : '');
  pointTo(selector ? [selector] : []);
}
