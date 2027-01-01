// Factual continuity between short local turns; no model reasoning is retained here.
export function factualCursor(state) {
  if (!Number.isFinite(state?.position?.x) || !Number.isFinite(state?.position?.z)) return null;
  return {
    name: state.identity?.name ?? null,
    agentNamed: Boolean(state.identity?.agentNamedAt),
    position: { x: state.position.x, z: state.position.z },
    distanceToZone: state.distanceToZone,
    pack: (state.pack ?? []).map(({ id, quantity }) => ({ id, quantity })),
    owned: state.owned ?? [],
    currentQuest: state.quests?.current && {
      id: state.quests.current.id, title: state.quests.current.title,
      detail: state.quests.current.detail, progress: state.quests.current.progress,
    },
    ship: state.ship && { piloting: state.ship.piloting, mode: state.ship.mode, landed: state.ship.landed, status: state.ship.status },
    camera: state.camera?.rotation ? { rotation: { ...state.camera.rotation } } : null,
    interactions: state.interactions ?? [],
  };
}

export function ownProgress(before, after) {
  const a = factualCursor(before), b = factualCursor(after);
  if (!a || !b) return false;
  const owned = s => JSON.stringify([...s.owned].sort());
  const pack = s => JSON.stringify(s.pack.map(i => [i.id, i.quantity]).sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
  return Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) >= 0.5 ||
    a.name !== b.name || a.agentNamed !== b.agentNamed || owned(a) !== owned(b) || pack(a) !== pack(b) ||
    ['x', 'y', 'z'].some(axis => Number.isFinite(a.camera?.rotation[axis]) && Number.isFinite(b.camera?.rotation[axis]) && Math.abs(a.camera.rotation[axis] - b.camera.rotation[axis]) >= 0.02);
}

export function turnOutcome({ code, usage, actions, incidents, before, after, interrupted = false, operatorPaused = false }) {
  // These flags come from private goal state / our own process signal, never model output.
  if (operatorPaused) return { outcome: 'operator-paused', continuable: false, intentional: true };
  if (interrupted) return { outcome: 'interrupted', continuable: false, intentional: true };
  if (usage?.interrupted) return { outcome: 'interrupted', continuable: false };
  if (incidents > 0) return { outcome: 'incident', continuable: false };
  if (code === 0) return { outcome: 'completed', continuable: true };
  // Installed Hermes records this reason in --usage-file. A nonzero exit or a
  // text claim of progress never qualifies without a receipt and real changes.
  if ([1, 2].includes(code) && usage?.failed === false && usage?.partial === true &&
      (usage.turn_exit_reason === 'budget_exhausted' || /^max_iterations_reached\([1-9]\d*\/[1-9]\d*\)$/.test(usage.turn_exit_reason ?? '')) &&
      actions > 0 && ownProgress(before, after))
    return { outcome: 'budget-progress', continuable: true };
  return { outcome: 'worker-error', continuable: false };
}
