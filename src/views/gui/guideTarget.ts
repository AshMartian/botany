import type { QuestObjective } from '@/stores/questStore';

// One voluntary hint at a time. Leave every action (including purchases)
// to the player and never take control of the cursor or the camera.
const cues: Record<string, string> = {
  enable: '[data-testid="status-power-toggle"]',
  food: '.irrigation button[aria-label="Water inlet"]',
  biology: '.irrigation button[aria-label="Water inlet"]',
  scanner: '.survey-journal > button',
  'mark-ore': '[data-testid^="ore-vein-"] button:enabled',
  dig: '[data-testid="excavator-resource-target"]',
  bottle: '[data-testid="water-bottle"]',
  processing: '.processor-order [aria-label="Automatic recipe"]',
  logistics: 'button[aria-label="Pickup buffer"]',
  storage: '.storage-transfer button[aria-label="Resource"]',
  excavation: '[data-testid="excavator-resource-target"]',
  splice: '.bench-toggle[aria-expanded="false"], .seed-bench .splice',
};
let stop: (() => void) | undefined;
export function pointTo(selectors: string[]) {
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
    clear();
    step++;
    tries = 0;
    if (step === selectors.length) stop?.();
  }
  function locate() {
    if (highlighted && !highlighted.isConnected) return stop?.();
    if (highlighted?.getClientRects().length) return;
    clear();
    const node = Array.from(document.querySelectorAll<HTMLElement>(selectors[step])).find(
      (el) => el.getClientRects().length
    );
    if (!node) {
      if (++tries > 175) stop?.();
      return;
    }
    highlighted = node;
    node.classList.add('quest-focus');
    requestAnimationFrame(() => {
      if (highlighted === node) node.scrollIntoView({ block: 'center', inline: 'nearest' });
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
      '.flowers button[aria-label^="Harvest"]:enabled',
    ]);
  }
  const key = goal.cue ?? goal.id;
  const selector = cues[key] ?? (goal.cue ? '[data-quest="' + key + '"]' : '');
  pointTo(selector ? [selector] : []);
}
