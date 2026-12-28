import { reactive } from 'vue';
import type { WorldAction } from '@/stores/playerStore';

export function actionIdentity(action: Pick<WorldAction, 'key' | 'text' | 'targetId'>): string {
  return JSON.stringify([action.key.toUpperCase(), action.targetId, action.text]);
}

/** The interaction service owns this clock; the HUD only displays it. */
export const actionFeedback = reactive({
  identity: '',
  key: '',
  targetId: undefined as string | undefined,
  sequence: 0,
  durationMs: 0,
  remainingMs: 0,
});
let tick: ReturnType<typeof setInterval> | undefined;
export function clearActionFeedback(): void {
  clearInterval(tick);
  tick = undefined;
  actionFeedback.remainingMs = 0;
}
export function showActionFeedback(
  action: Pick<WorldAction, 'key' | 'text' | 'targetId'>,
  durationMs: number
): void {
  clearActionFeedback();
  Object.assign(actionFeedback, {
    identity: actionIdentity(action),
    key: action.key.toUpperCase(),
    targetId: action.targetId,
    sequence: actionFeedback.sequence + 1,
    durationMs,
    remainingMs: durationMs,
  });
  const end = Date.now() + durationMs;
  tick = setInterval(() => {
    actionFeedback.remainingMs = Math.max(0, end - Date.now());
    if (!actionFeedback.remainingMs) clearActionFeedback();
  }, 100);
}

export function cooldownLabel(): string {
  return (Math.ceil(actionFeedback.remainingMs / 100) / 10).toFixed(1) + 's';
}
