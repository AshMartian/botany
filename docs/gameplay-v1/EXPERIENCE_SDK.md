# Colony experience hooks

Use `gainExperience` from `@/services/Experience` when a committed player action should award colony XP. The balance rules live in `src/models/ExperienceRewards.ts` and [XP balance](XP_BALANCE.md). Bio XP is a separate research ledger.

```ts
import { gainExperience } from '@/services/Experience';

// Run after the paid action succeeds, never for a preview or rejected attempt.
const result = gainExperience({ source: 'research.sample', amount: 3 });
if (result === 'save-failed') {
  // Retain a durable pending reward in the owning system if this action must be retried.
}
```

A source is a stable, descriptive, namespaced action name; choose the amount from the shared balance rules. The amount must be a positive safe integer. The return value is `awarded`, `invalid`, `already-awarded`, or `save-failed`. XP changes only after the colony save succeeds. Successful gains update lifetime XP, so the existing XP flare and level progression work without a UI call.

For an action whose work can be refunded or retried, supply a globally unique and stable receipt key. Use a namespace, identify the owner and the work, and do not reuse a key for unrelated rewards. A receipt and its XP are saved together. Related keys are also marked as awarded, useful when one operation includes several separately rewardable activities.

```ts
gainExperience({
  source: 'factory.install',
  amount: 3,
  once: { key: `factory:${encodeURIComponent(factoryId)}:machine:${machineKind}` },
});
```

The receipt prevents the *XP award* from repeating; it does not make the underlying gameplay operation atomic with the XP save. If recovery must span both, persist an outbox or receipt with the original transaction and award as part of its recovery protocol. Do not rerun a paid action merely because the XP save failed. Callers must retain enough durable information to retry the award safely. Keys are part of saved game data and must remain stable across versions. Use `relatedKeys` only for work already included in the primary reward.

## Hooking actions

`startColonyExperience` in `src/services/ColonyExperience.ts` subscribes to shared Pinia actions, rather than UI clicks, so console, world and touch controls follow the same rules. Capture inputs before an action if it can mutate them, then use `after` and the action's actual success result. Do not grant XP for loading, previews, failure, automated ticks or editing existing work. Direct world interaction handlers may call `gainExperience` after their committed inventory/terrain operation, as in `VolumetricExcavationHandler`.

```ts
store.$onAction(({ name, after }) => {
  if (name === 'completeSample') after((ok) => {
    if (ok) gainExperience({ source: 'research.sample', amount: 3 });
  });
}, true);
```

Make subscriptions disposable; `startColonyExperience` returns a stop function and prevents duplicate subscriptions for the same colony. Test real success, rejection, cancellation, repeated actions, reload and any refund or retry path, as applicable. For scans, compare discoveries inside the scanner's own transaction, not global state before an asynchronous wait.

## Observing SDK gains

```ts
import { onExperienceGain } from '@/services/Experience';
const stop = onExperienceGain(({ source, amount }) => {
  console.log(source, amount);
});
// On disposal: stop();
```

Listeners run synchronously **after** a successful SDK save. A failing listener cannot roll back the award or prevent other listeners. This hook observes SDK calls only: it is not a durable event stream and does not replay gains after reload. The quest, construction-history, worksite, delivery, water-outbox and simulation paths use their own atomic XP-plus-state saves; they are not SDK events. For a complete UI total, observe `colony.lifetimeXP` as `RewardFlare.vue` does, rather than treating this hook as an accounting ledger.

## Transaction-owned awards

When XP must commit with another colony state change, keep it in that owner's single `savePatch` or existing transaction. Examples are quest receipts in `guidanceStore`, water outbox settlement in `utilityStore`, worksite delivery records in `colonyStore`, construction placement and undo/redo offsets in `ColonyExperience`, and resident/moss simulation. Do not call `gainExperience` a second time after these commits: that would split the atomic update or double award. Document the source and test the receipt/failure path in the owning subsystem. Never directly mutate XP for a new independent action.

Inventory movement into or out of a production buffer is not an XP event, including construction supply loading. Credit productive work at its own committed source instead; delivering materials to a construction worksite retains its separate delivery reward.
