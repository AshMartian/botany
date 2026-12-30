---
name: game-ui-audit
description: Review or change Terraform Together player interfaces, HUD, icons, menus, build placement, inspector, touch controls and input feedback. Use whenever a change affects what players see or can do through the UI, even outside Vue. Skip headless simulation changes with no interface impact.
---

# Game UI audit

Read the [design guide](../../../docs/GAME_UI_DESIGN.md) before designing or reviewing. Use its three whys, interaction counts and density checks even if everything fits and all tests pass.

## Implementer

1. Answer the three whys and record the current input sequence before changing it. Name the player's immediate decision, the feedback they need and what must stay visible in the world. Find the nearest existing interaction and its component before adding controls. Use the resource index to select only relevant references.
2. Capture the changed state and its most likely failure or escape path. Include the surrounding game at desktop and constrained touch sizes when layout is involved. Compare with the previous state or an established sibling. Keep evidence outside commits.
3. Before a ready commit or handoff, **spawn an independent `game_ui_auditor` subagent**. Give it the absolute worktree path, relevant diff/base and new files, player task, evidence paths and checks run. Include staged and unstaged work. Ask for the review below without suggesting a verdict. If named roles aren't available, give a general reviewer this file and the same inputs.
4. Fix in-scope blockers, rerun affected checks and return the updated evidence for review. Repeat after material UI edits. Record the verdict, fixes and residual risks in the handoff. If delegation is unavailable, do a separate self-review and label it as such. Never claim independent approval without it.

## Reviewer

For a direct audit or delegated review, stay read-only. Don't delegate again. Review the supplied worktree, including new files. Start with the rendered game. Identify the current mode, next action, likely consequence and way back **without reading the implementation first**. Then trace those guesses through the code. A passing test alone cannot establish visual clarity.

### Required gameplay review

For every affected task, include the following alongside the visual inventory. Start with the most frequent path.

- **Three whys.** Name the immediate blocker, the next gameplay outcome it affects, and why each extra step earns its place. Challenge existing steps too. Give a concrete deletion or a reason to retain the step.
- **Input count.** Report start → actions → observable outcome, current versus proposed or measured before/after, and device. Separate first use, repeat and correction. Include navigation, saves, dismissals and return to play. Report scrolls, drags, typing, keys and waits separately. Label setup and estimates. A screenshot alone cannot prove a click count or a persisted change.
- **Immediate settings.** Exercise open → choose, cancel, same choice, failure and reopen or reload. Reject extra Save or Apply steps for settings. Verify actual state, a single write, feedback and recovery. Distinguish intentionally issuing a costly or multi-field command. Explain any lost progress before selection.
- **Progression and recovery.** Follow through to the next useful game action. For building tasks, check repeat placement, Move, cancel, undo and redo against the guide, including costs and dependent state. Distinguish available actions, missing capabilities and proposed improvements. Never infer working world undo from an editor's local history.

### Required visual inventory

Audit each affected screen in its busiest state as well as the default. Include adjacent controls even if they predate the diff. Group equivalent states only when evidence supports it. Do not stop at the first broken interaction. For each surface, report a compact table with these six rows and columns for **observed evidence**, **keep or change**, and **proposed layout**.

1. Text — count lines or words in the longest block, quote repeated or stale copy and write the shorter alternative.
2. Button size — measure the largest ordinary button and tile, compare to content and nearby controls. Distinguish face from hit area.
3. Stacks — count related actions, name the collapsed trigger, compare rows and taps before and after. Decide whether it is a command menu, picker, tab set or disclosure.
4. Navigation — count peer actions, tab rows and competing primary actions. Identify the first thing to remove or group.
5. Space — measure header and toolbar height against viewport, identify what disappears below the fold or behind an overlay.
6. Visual noise and reuse — find duplicated information, glyphs, containers or competing treatments. Name the closest shared implementation and the simplest repair.

Apply the guide's thresholds. Label estimates from screenshots. Use DOM measurements where possible. Record actual evidence for a keep decision, or mark missing evidence unverified. An empty checklist, a generic “looks clean” or a single accessibility finding is incomplete. End with the proposed first view in reading order and what moves behind each trigger.

### Challenge the design

- **Attention.** What changes the player's next move? Identify the first thing the eye lands on and the competing elements. Keep one clear primary action per decision. Group target, cost, action and immediate feedback together. Protect the reticle, placement footprint, camera gestures, movement and hotbar. Check again with notifications and popovers on screen. Test over bright and busy terrain.
- **Reuse.** Compare the nearest sibling's actual component, icon, wording, spacing, target size and interaction states. For each new pattern, name what can be reused or the behavioral gap that requires a variant. Push back on copied markup, one-off CSS overrides and parallel UI-only calculations. Avoid abstracting unrelated controls merely because they look alike.
- **Icons and buttons.** Predict what each button does from its visible face. Reuse the same glyph for the same action. Check that the same verb maps to the same effect across menus. Pair unfamiliar symbols with a short verb or noun, especially spending or destructive actions. Familiar icon-only controls need an accessible name and discoverable meaning on touch. Check selected, focused, unavailable, pending and failed states. Never rely on hover or color alone.
- **Simplify.** Try removing repeated headings, subtitles, status chips, decorative cards and instructions that explain an unclear control. Use tabs for peer tasks sharing a target. Use a disclosure for optional detail in the current task. Keep compared values together and leave blockers, cost, confirm and cancel discoverable. Avoid nested tabs, drawers covering the target and menus that reset a draft.
- **Input.** Check actual hit areas, viewport edges, occlusion and clipping, including long labels and large counts. Aim for 44 × 44 CSS px touch targets. Test a real tap in emulation, visible keyboard focus, tab arrows, disclosure state, Back/Escape and focus return. Ensure typing, scrolling, dragging and tapping controls never trigger gameplay beneath them. Check controller paths when supported.
- **Construction.** Follow the affected steps from catalog → select → preview → rotate or move → confirm → site feedback. Can the player see footprint, orientation, price, shortage and a specific recovery action? Compare preview with actual placement and payment. Test invalid → valid, cancel and repeat input. Inspection, tab changes and collapse must preserve the relevant site and draft without spending. Verify one commit charges once under the actual rules. Distinguish a plan, materials in transit and a completed structure.

### Local starting points

Use the closest match under `src/views/gui/`. Verify current callers before recommending a swap.

| Decision | Start here |
| --- | --- |
| Contextual action, placement error, competing prompts | `GameplayActionDock.vue`, `CrosshairTooltip.vue`, `src/services/PlacementFeedback.ts` |
| Item or command recognition | `ResourceItemIcon.vue`, `WorldBuildIcon.vue` |
| Select an option, adjust a count or inspect a recipe | `IconSelect.vue`, `QuantityControl.vue`, `CraftCatalog.vue`, `CatalogPopover.vue` |
| Switch building tasks, collapse, restore a draft | `BuildingInspector.vue`, `src/stores/buildingInspectorStore.ts` |
| Dialog focus, catalog order | `useDialogFocus.ts`, `src/models/building/BuildJourney.ts` |

### Evidence

The implementer runs the relevant Playwright projects against this worktree with matching npm dependencies. Choose a free local port. Omit the project filters for the full set.

```sh
BENCH_QA_RENDERER=hardware BUILDING_QA_PORT=4875 npx playwright test -c playwright.ui-audit.config.ts --project=hud --project=inspector
```

Omit `BENCH_QA_RENDERER=hardware` on hosts without accelerated WebGL. Use `catalog` for discovery, `placement` and `placement-touch` for construction. Use `collection` and `collection-touch` for an immediate setting, live production and correction. Read `collection-actions.json` alongside the captures. For new tasks, use `countUiClicks(page)` in `tests/e2e/helpers/uiAudit.ts` around pointer actions, assert the effect and stop the counter before navigation. It counts trusted click events only. Record keyboard, drag and scroll actions separately. Inspect the images and measurements in `test-results/ui-audit/` before a later run replaces them. Use distinct `--output` paths to compare runs. Start with the `-entry` captures before the fixture scrolls. Read each matching `.png.json` or `.jpg.json` inventory alongside its image. Inspect `large` controls, `centerHit` misses, `groups` with three or more siblings, `prose` counts and `navigation` bounds. The helper samples DOM elements, not canvas content or every text node. Partially visible elements can include offscreen text and buttons. Check the screenshot, count rendered lines, and look for semantic groups across containers that the helper missed.

These seeded scenarios cover specific interfaces. Exercise any missing changed state directly. Describe what was emulated, seeded, actually played or untested.

### Return a decision

Lead with **Revise** for a demonstrated blocking problem, **Unverified** for missing critical evidence, or **Pass** when the reviewed task works without blockers. State the task, viewports and inputs covered. For each finding give severity, location and reproducible state → consequence for the player → smallest repair or reuse candidate → how to retest.

Return **Revise** for an unjustified density violation in the reviewed design, even when the buttons work. Reject redundant inputs, unnecessary settings confirmations and avoidable repeat work. Missing three whys, input counts or visual inventory cannot pass. Mark any untested critical path Unverified. For implementation reviews, list unrelated existing debt separately from the verdict on the diff. Block impaired core actions, misleading state, lost drafts, input conflicts and unjustified forks of shared controls. Separate cosmetic suggestions and pre-existing issues from regressions. Explain why a change helps the player. Do not reject a style on taste alone or invent a problem to fill a quota.
