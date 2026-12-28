import { reactive } from 'vue';
import type { WorldAction } from '@/stores/playerStore';

export type ResourceChange = { itemId: string; delta: number };
export type ReportResourceChange = (changes: readonly ResourceChange[]) => void;
type ResourceAction = Pick<
  WorldAction,
  'key' | 'targetId' | 'text' | 'displayText' | 'resourceItemId' | 'resourceIntent'
>;
export function resourceFeedbackKey(
  action: ResourceAction,
  itemId = action.resourceItemId
): string {
  return JSON.stringify([
    action.key.toUpperCase(),
    action.targetId,
    action.resourceIntent ?? action.displayText ?? action.text,
    itemId,
  ]);
}
export const resourceFeedback = reactive(
  new Map<string, { delta: number; sequence: number; completedAt: number }>()
);
export const resourceReceipt = reactive({ action: null as WorldAction | null, sequence: 0 });
const receiptTimers = new Map<string, ReturnType<typeof setTimeout>>();
let receiptSequence = 0;
export function clearResourceFeedback(): void {
  for (const timer of receiptTimers.values()) clearTimeout(timer);
  receiptTimers.clear();
  resourceFeedback.clear();
  resourceReceipt.action = null;
}
/** Providers report only their own durable, completed inventory transaction. */
export function completeResourceAction(
  action: WorldAction,
  changes: readonly ResourceChange[]
): void {
  for (const { itemId, delta } of changes) {
    if (!itemId || !Number.isFinite(delta) || !delta) continue;
    const key = resourceFeedbackKey(action, itemId),
      sequence = ++receiptSequence;
    clearTimeout(receiptTimers.get(key));
    resourceFeedback.set(key, { delta, sequence, completedAt: Date.now() });
    resourceReceipt.action = { ...action, resourceItemId: itemId, resourceDelta: delta };
    resourceReceipt.sequence = sequence;
    receiptTimers.set(
      key,
      setTimeout(() => {
        receiptTimers.delete(key);
        resourceFeedback.delete(key);
        if (resourceReceipt.sequence === sequence) resourceReceipt.action = null;
      }, 1000)
    );
    // A short-lived bounded HUD history, independent of save/progression state.
    if (receiptTimers.size > 12) {
      const oldest = receiptTimers.keys().next().value;
      if (oldest !== undefined) {
        clearTimeout(receiptTimers.get(oldest));
        receiptTimers.delete(oldest);
        resourceFeedback.delete(oldest);
      }
    }
  }
}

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
