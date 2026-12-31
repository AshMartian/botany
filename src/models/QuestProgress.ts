import type { QuestObjective } from '@/stores/questStore';

// Only a completed machine cycle can satisfy these lessons.
export const automaticRecipes: Partial<Record<string, readonly string[]>> = {
  processing: ['refine_iron_ore', 'refine_silica_ore', 'refine_iron', 'refine_silicon'],
  'ore-refining': ['refine_iron_ore', 'refine_silica_ore'],
  'service-parts': ['craft_maintenance_kit'],
};

const projects: Record<string, string> = {
  service: 'logistics',
  'utility-refill': 'water',
  'paid-trade': 'landing',
  'service-parts': 'processing',
  recycling: 'storage',
  foundation: 'water',
  'ore-logistics': 'logistics',
  'ore-refining': 'processing',
  'atmospheric-oxygen': 'arrival',
  'atmospheric-methane': 'arrival',
  polar: 'logistics',
};

// A suggested path, never a restriction on building or completing goals early.
export function activeIds(rows: QuestObjective[], next?: QuestObjective) {
  const done = new Set(rows.filter((q) => q.complete).map((q) => q.id));
  // Keep the next tunnel job visible without crowding out early starter goals.
  const tunnelJob = rows.find((q) => q.chapter === 'tunnel-boring' && !q.complete);
  const tunnelReady = done.has('ore-refining') || done.has('borer-workshop');
  const current = rows.find((q) => !q.optional && !q.complete);
  return rows
    .filter(
      (q) =>
        q.id === next?.id ||
        (!q.complete &&
          (q === current ||
            (q.optional &&
              (q.chapter === 'tunnel-boring'
                ? q === tunnelJob && tunnelReady
                : q.id.startsWith('replace:') || done.has(projects[q.id])))))
    )
    .map((q) => q.id);
}

// Reuse the same ordering for the journal list, initial selection and save.
export function activeOrder(
  rows: QuestObjective[],
  next?: QuestObjective,
  previous: string[] = [],
  tracked?: string | null
) {
  const ids = activeIds(rows, next);
  if (tracked && rows.some((row) => row.id === tracked && !row.complete)) ids.push(tracked);
  return [...new Set([...previous.filter((id) => ids.includes(id)), ...ids])];
}

export function questReward(q: QuestObjective) {
  if (q.optional) {
    switch (q.id) {
      case 'borer-kit':
        return 20;
      case 'borer-auto':
      case 'borer-freight':
        return 16;
      case 'borer-drive':
      case 'paid-trade':
      case 'atmospheric-methane':
      case 'polar':
        return 12;
      case 'borer-cutter-disc':
      case 'borer-crawler-drive':
      case 'borer-guidance-array':
        return 10;
      case 'borer-workshop':
      case 'service-parts':
      case 'ore-logistics':
      case 'ore-refining':
      case 'atmospheric-oxygen':
        return 8;
      default:
        return 5;
    }
  }
  switch (q.id) {
    case 'starter-shovel':
    case 'gather':
    case 'replicator':
    case 'first-wire':
    case 'refinery':
    case 'field-tools':
    case 'ore-survey':
      return 2;
    case 'grid-reserve':
    case 'night-power':
    case 'power':
    case 'ore-extraction':
    case 'ice-access':
    case 'excavation':
    case 'storage':
    case 'processing':
    case 'logistics':
      return 4;
    case 'water':
    case 'food':
    case 'housing':
    case 'recreation':
    case 'landing':
    case 'services':
      return 6;
    case 'arrival':
    case 'lab':
    case 'pollinators':
      return 12;
    case 'splice':
      return 20;
    default:
      return 8;
  }
}
export function journalOrder(rows: QuestObjective[], active: string[], completed: string[]) {
  // Incomplete objectives keep their activation order. Old saves already
  // recorded completions in acquisition order, including out-of-order play.
  const rank = (q: QuestObjective) => {
    const a = active.indexOf(q.id);
    if (a !== -1) return a;
    if (q.complete) {
      const index = completed.indexOf(q.id);
      return active.length + (index < 0 ? 0 : completed.length - index);
    }
    return Number.MAX_SAFE_INTEGER;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}
