/** Read-only projection of the live quest and guidance stores. */
export interface QuestSummary {
  id: string;
  title: string;
  detail: string;
  complete: boolean;
  optional: boolean;
  chapter: 'deep-resources' | 'tunnel-boring' | null;
  progress: { value: number; total: number; unit: string | null } | null;
  recipeId: string | null;
  blueprintId: string | null;
  inspectId: string | null;
  tracked: boolean;
  claimed: boolean;
  trackable: boolean;
  turnInAvailable: boolean;
  recovery: boolean;
}

export interface ReadyQuestSnapshot {
  ready: true;
  journal: {
    open: boolean;
    page: 'quests' | 'progress';
    view: 'detail' | 'list';
    selectedId: string | null;
  };
  trackedId: string | null;
  current: QuestSummary | null;
  next: QuestSummary | null;
  selected: QuestSummary | null;
  warnings: string[];
  counts: { total: number; complete: number; main: number; mainComplete: number };
  pending: boolean;
  error: string | null;
  scope: 'Shared-world quest progress; completion can include other players.';
}

export interface UnreadyQuestSnapshot {
  ready: false;
  reason: 'Quest journal is not ready.';
}

export type QuestSnapshot = ReadyQuestSnapshot | UnreadyQuestSnapshot;

/** Browser-only function passed directly to Playwright's page.evaluate. */
export function readQuestSnapshot(): QuestSnapshot;
