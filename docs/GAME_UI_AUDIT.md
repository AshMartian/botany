# Reviewing the HUD and build controls

A player holding a kit needs to see where it will land, whether it fits, what it costs and how to back out. Every persistent element competes with that information and the world behind it. Start reviews by asking what decision each element supports.

Apply the [interface design guide](GAME_UI_DESIGN.md) to text, control size, grouping, screen space and component reuse.

## How to use the reviewer

The [resource index](../RESOURCE_INDEX.md) and [source instructions](../src/AGENTS.md) direct UI authors to use [`$game-ui-audit`](../.agents/skills/game-ui-audit/SKILL.md) and request a separate [`game_ui_auditor`](../.codex/agents/game-ui-auditor.toml) review before submission. For a standalone audit, try this request.

> Use $game-ui-audit to review the HUD while walking and aiming at a worksite. Compare the collapsed scanner and open settings on a narrow phone. Show what competes with the next action and which control to reuse.

[Codex skills](https://developers.openai.com/codex/skills/) support explicit and implicit selection. [Project subagents](https://developers.openai.com/codex/subagents/) provide the reviewer role. The instructions tell the author to delegate once the combined change is playable. This is an agent workflow. Git and the Ashbox publisher do not start an AI session or verify a verdict. A tool that ignores project instructions can skip this review.

## Trace a setting into gameplay

Start with a paused Terr-C, Operate open and the collection picker in view. Ask why the player is here (collect ore), why it matters (feed the Refinery), and why each input is necessary. Opening exposes the available materials and choosing commits the target. A second Save adds no information. Resume is separate because changing a target must respect a deliberate pause.

Run the `collection` and `collection-touch` review projects. Expect two clicks or taps to assign Iron Ore. Check the active vein and cycle reset, then resume once and wait for three units across two veins without more input. Switch back to local regolith in two inputs and verify the three units remain. The setup supplies surveyed ore and wind power. This measures the picker and production loop, excluding travel, scanning and finding the inspector. Use the separate ore UI test for a field scan and a reload.

## What to borrow

| Reference | Useful practice | How to apply it here |
| --- | --- | --- |
| [Game UI/UX skill](https://github.com/parodyband/game-ui-ux/blob/main/skills/game-ui-ux/SKILL.md) | Review the state transitions behind each control. | Check an unavailable blueprint, a valid preview, a cancellation and a committed action against the same rules. |
| [Impeccable](https://github.com/pbakaus/impeccable) | Separate design critique from technical inspection. | Read the screenshot first. Then check the DOM, component reuse, hit tests and transactions. |
| [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines) | Inspect keyboard access, actionable feedback and interaction details. | Check focus return and whether a disabled build control tells the player what to change. |

These skills informed the local review. No third-party installer or live rules download is needed.

## Decisions that often go wrong

- **“Make it cleaner” becomes a row of mystery icons.** [Nielsen Norman Group's icon research](https://www.nngroup.com/articles/icon-usability/) explains how recognition depends on prior experience. Keep a familiar close glyph compact. Pair an ambiguous transfer arrow with “Deposit” or “Withdraw” and name its destination. Check the meaning with no tooltip.
- **Every new feature gets another panel.** [Xbox guidance on UI navigation](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/112) emphasizes predictable navigation across screens. Put another view of the same site in the shared inspector. Keep a shortage beside the build action. Hide the recipe breakdown until requested. Use [tabs](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/) to switch peer tasks and a [disclosure](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/) to reveal detail. Check focus, selection and expanded state.
- **The preview looks finished but disagrees with the action.** [Factorio's blueprint flow](https://wiki.factorio.com/Blueprint) illustrates the difference between a cursor preview, a plan and construction. Verify which state the player is in, what payment actually occurs and what cancel preserves. Give an invalid footprint a reason and a remedy [in addition to color](https://gameaccessibilityguidelines.com/ensure-no-essential-information-is-conveyed-by-a-fixed-colour-alone/).
- **A large button passes while another layer steals its taps.** The [44 CSS pixel enhanced target guideline](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html) informs the game's touch checks. Check the center and edges against the topmost element during play, including when a notification appears. A bounding box alone cannot show that the intended button receives input.

## Example from local main at `353c6e2`

**Revise the mobile notification placement.** In a seeded Chromium touch capture at 390 × 844, two quest completion notices covered the centers of Stop walking and Jump while the scanner was collapsed. The second notice also crossed the movement area. A player could open or dismiss a quest while trying to stop. This is an observed overlap, not a recorded mis-tap or a physical-device result.

[GameNotifications.vue](../src/views/gui/GameNotifications.vue) reserves the action dock and hotbar but omits the movement controls. Its notice cards accept pointer events. The [HUD test](../tests/e2e/compact-mobile-hud.spec.ts) checks the dock against the movement controls but does not include the notices in that comparison.

**Smallest repair to test.** Reserve the active movement regions in the existing notice positioning logic. Defer excess notices when space runs out. In a regression test, deliberately trigger two simultaneous notices and check hit ownership on Stop, Jump and the joystick before dismissal. Check the notices remain accessible afterward. Use the [audit config](../playwright.ui-audit.config.ts) for the surrounding scenarios. Incidental quest timing can vary between runs.

**Two meanings for Scan.** In the 375 × 667 drawer, [TouchDock.vue](../src/views/gui/topbar/TouchDock.vue) displays “Scan” for an action that equips the scanner. The [tool panel](../src/views/gui/toolSettings.ts) displays “Scan” to perform a survey, which also [cancels mobile walking](../src/stores/surveyToolStore.ts). Try “Equip scanner” for the first action. Verify the label fits and that players can see the remaining charge and survey result without hunting below the fold.

## What the stricter design review caught

Seeded Chromium captures on a 344 × 740 viewport exposed issues that passed reachability checks. The recommendations below describe changes to try. They have not been applied to gameplay.

| Surface | Observed problem | Proposed first view and tradeoff |
| --- | --- | --- |
| Build catalog | Five category buttons occupy four rows. The first building card begins around y = 720. After scrolling, the Terr-B card has three prose blocks of 36, 19 and 19 words. | Keep search and a single “Category · All ▾” picker, then show name, availability, cost and placement. This saves three rows for one extra tap when changing category. Put the tutorial and operating instructions in Details. |
| Operate | A ten-command toolbar, site header and four tabs use the top 243 px. Three more modes, search and batch controls precede 95 × 118 recipe buttons. Only one complete row of recipes fits. | Fold global tools while inspecting. Compare a compact recipe row with the tiles. Keep image, quantity and full distinguishing name. Keep frequent crafting direct and check that the receipt remains visible. |
| Connections | Nine commands wrap across seven rows. The last gas outlet is clipped on entry. The header still asks for a recipe. | Keep Power and Conveyor direct. Use “Connect pipe ▾” for six gas and direction commands. Aim for three rows and one extra tap for gas. Keep the selected port and Back visible during routing. |
| Manage | Power source appears twice. A full-health card uses roughly 213 px to show 100% condition and an unavailable repair. | Keep the footer power reading. Fold the healthy state to one condition line. Reveal service cost when needed. Keep the dismantle warning next to confirmation. |
| Compact crafting | At 320 × 640 the open Craft Wire details can cover the tab centers after crafting. | Preserve the visible close action. Recheck popover placement with the receipt and shortage present. The test explicitly closes the popover before navigating. |

For each audit, read the entry screenshot and its JSON inventory before the scrolled state. Compare the named groups to the task, since the automatic grouping uses DOM siblings. A shared parent cannot tell whether its children represent alternatives, unrelated commands or a comparison.
