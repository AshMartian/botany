// Passed directly to Playwright evaluate: keep this function self-contained.
// Observation reads existing getters; it must not remember, track or submit.
export function readQuestSnapshot() {
  const stores = window.__colonyStores();
  const quests = stores.get('quests'),
    guidance = stores.get('guidance'),
    colony = stores.get('colony');
  if (!quests || !guidance) return { ready: false, reason: 'Quest journal is not ready.' };
  const rows = quests.objectives ?? [],
    next = quests.next;
  const compact = (q) => {
    if (!q) return null;
    const row = rows.find((item) => item.id === q.id);
    const claimed =
      (guidance.submittedIds ?? []).includes(q.id) ||
      Object.hasOwn(colony?.data?.questAwards ?? {}, q.id);
    return {
      id: q.id,
      title: q.title,
      detail: String(q.detail ?? '').slice(0, 700),
      complete: !!q.complete,
      optional: !!q.optional,
      chapter: q.chapter ?? null,
      progress: q.progress
        ? { value: q.progress[0], total: q.progress[1], unit: q.progress[2] ?? null }
        : null,
      recipeId: q.recipeId ?? null,
      blueprintId: q.blueprintId ?? null,
      inspectId: q.inspectId ?? null,
      tracked: guidance.trackedQuestId === q.id,
      claimed,
      trackable: !!row && !row.complete,
      turnInAvailable: !!row?.complete && !claimed && !guidance.submitting,
      recovery: !!row?.complete && !q.complete,
    };
  };
  const main = rows.filter((q) => !q.optional);
  return {
    ready: true,
    journal: {
      open: !!guidance.journalOpen,
      page: guidance.journalPage,
      view: guidance.journalView,
      selectedId: guidance.selectedQuestId ?? null,
    },
    trackedId: guidance.trackedQuestId ?? null,
    current: compact(guidance.trackedObjective),
    next: compact(next),
    selected: compact(rows.find((q) => q.id === guidance.selectedQuestId) ?? next ?? rows[0]),
    warnings: [...(quests.warnings ?? [])],
    counts: {
      total: rows.length,
      complete: rows.filter((q) => q.complete).length,
      main: main.length,
      mainComplete: main.filter((q) => q.complete).length,
    },
    pending: !!guidance.saving || !!guidance.submitting,
    error: guidance.storageMessage || null,
    scope: 'Shared-world quest progress; completion can include other players.',
  };
}
