# Terraform Together interface design guide

**Let the player see the work.** A field tool should feel like an instrument. A building inspector should feel like a control panel for one machine. If a player has to read instructions to find the action, reorganize the controls before adding more words.

## Ask three whys before adding or keeping a control

For each player task, work from an observable outcome back to the smallest interface. Apply these questions to the existing controls as well as the proposed change. Keep the reasoning in the review. The screen only needs the answer the player can use.

1. **Why now?** What is the player trying to achieve, and what blocks them in this state?
2. **Why does that matter to the next action?** Which resource, decision, skill, recovery or unlock becomes possible? For settings, identify the activity they make easier to see, control or resume.
3. **Why does this step deserve a separate input or space on screen?** What breaks if we delete it, apply the choice directly or combine it with the previous step? Remove steps that add no decision, feedback or protection.

For example, a player needs Iron Ore because the Refinery lacks feedstock. A working Terr-C can supply the ore that becomes Iron for Wire. Picking the resource already states the desired outcome. A second Save contributes no decision. Show the chosen resource and remaining supply, then let the player resume work.

## Count the path to a result

Measure from a named starting state to a **visible, working result**. Count each click or tap including opening, selection, mandatory dismissal, return and refinding the target. Record keystrokes, drags, scrolls, typing and waits separately. Count one touch once even when the browser emits both pointer and click events. Separate fixture setup and test-only assertions from player input. Never describe a pre-opened menu as the whole path from the world.

Compare the first use, the next repetition, and recovery from a mistake on the same device. Show the input sequence, before and after counts, and any added navigation. Label inferred or proposed numbers. If a dropdown saves three rows but adds a tap on every harvest, keep the frequent action direct or remember the last choice. For repeated construction, preserve the selected blueprint, camera, rotation and valid snap when appropriate, with an obvious way to exit.

| Intent | Target from a visible control | Expected result |
| --- | --- | --- |
| Toggle a preference | One tap | The effect and state change together. |
| Choose a menu setting | Open → choose, two taps total | Selection takes effect and the menu closes. No Save, Apply or dismissal step. |
| Edit text or a continuous value | Edit → finish with Enter, blur or gesture end | Preview where useful, persist a valid edit once, let Escape abandon the draft. |
| Issue a consequential command | Configure → one named action | Show exact cost, affected target or lost progress before committing. Avoid a second generic confirmation. |

Open, hover, arrow navigation, Escape and reselecting an unchanged value must have no side effects. Show a pending state for slow writes, avoid duplicate submissions and preserve focus. Check the real effect, persistence after reopening or reloading when applicable, and recovery on failure. Keep the last confirmed value or restore it with a local, actionable error. Never let a late result change another site's display.

Separate settings from commands. A resource selection can directly retarget a machine. Warn about any restarted cycle at the choice. Planning a multi-field drill path, paying for a building, replacing a queue or dismantling a site needs an intentional action with a clear verb. Never trigger those operations by browsing a picker.

## Check recovery and the next build

For each construction change, test the fastest safe correction and identify where play resumes. Treat these as design targets. Verify which actions actually exist before claiming support.

- **Move.** From a selected building, prefer Move → preview → place. Keep the original intact until the destination is valid and accepted. Show invalid ground, connection limits and any fee in the preview. Cancel returns to the same site without spending. Compare this path against dismantling, rebuilding and restoring links.
- **Undo and redo.** Prefer one action each when safe. Give the active editor priority over world history and preserve text editing shortcuts. One completed gesture should make one history entry. Test cancel, undo → redo, and undo → different edit, which clears redo. A rejected edit consumes no history.
- **A running world.** For committed changes, recheck occupancy, links, inventory, production, deliveries and receipts. Preserve building identity, stock, orders and progression. Never rewind unrelated simulation time or duplicate payments, refunds or rewards. When reversal is unsafe, explain the blocker and provide a specific recovery route. A paid move is a new command and must show its cost.
- **Close the loop.** After the action, verify a meaningful result such as ore reaching output, a connected machine receiving power or the next site becoming placeable. Identify wasted trips through menus, lost context and forced repetition. Offer the next useful action only when it is available.

## Decide what deserves space

| Surface | Keep in sight | Reveal on demand |
| --- | --- | --- |
| Walking and surveying | Tool and charge, relevant target, one next action, movement | Scan history, tuning, completed objectives |
| Placing and routing | Footprint, orientation, validity, cost or shortage, rotate, confirm, cancel | Catalog, full supply breakdown, advanced alignment |
| Inspecting a building | Site, selected task, live state, editable value and its action | Other tasks, repair details, history, explanations |
| Browsing recipes | Recognizable result, quantity, affordability, selection | Ingredient tree, lore, alternative production paths |

Give the eye a short route from **target → state or cost → action → result**. Keep related values on a common baseline, units next to numbers and comparable quantities in aligned columns. Keep locations stable when values change. Reserve one prominent action per decision. A secondary action should recede. A warning should interrupt only when it changes the decision.

In a live view, protect the work area and movement regions. A narrow inspector can occupy the screen for focused management. Provide a clear way back to the site before the next spatial action. Avoid simultaneously displaying the entire global toolbar, inspector navigation, an open picker and a help panel. Replace the previous layer or fold it away while preserving selection.

## Density checks that require a finding

These are local review thresholds for ordinary game screens at default scale. They are starting points for judgment, not accessibility standards. **Flag every match.** Recommend a smaller design or explain the concrete player cost of reducing it. A missing measurement, “it fits” or a passing layout test cannot justify a pass.

| Inspect each state | Flag for review | First correction to try |
| --- | --- | --- |
| Text wall | Persistent instructions over two rendered lines or 20 words per group, two adjacent prose blocks, a repeated fact, or a necessary result pushed below the fold | Lead with the value and one useful verb. Keep one reason and remedy. Move background to details. |
| Oversized controls | Ordinary single-line button taller than 52 CSS px, full-row short button with over half its face empty, or an action tile taller than two 44 px rows | Size the face to content, remove extra padding, use a compact row. For a tile, identify what the picture or comparison buys. Preserve touch area. |
| Stacks | Three or more adjacent choices for one parameter, repeated verb or family of commands, or three stacked secondary actions | Sketch a single named trigger showing the current choice. Count closed rows saved and extra taps. Keep a frequent action direct. |
| Navigation | More than four peer tabs, a wrapping toolbar, two competing tab rows, or unrelated controls mixed in one group | Group by the player's task. Pull mode selection apart from actions. Keep a short stable set of tabs. |
| Lost space | Stacked headers and navigation consume over a quarter of screen height, a panel hides its world target, or the next action requires scrolling past explanations | Measure occupied height. Remove repeated chrome. Collapse optional sections first and give content one scroll region. |
| Visual noise | Multiple primary treatments, repeated containers inside containers, gratuitous badges, multiple simultaneous reward cards, or differently styled copies of the same interaction | Remove one layer. Use alignment and spacing, consolidate updates and reuse the closest control. |

Never reduce type, truncate the key distinction, shrink a hit area or hide a consequence to meet a budget. Large text, deliberate motor accommodations, safety information, tutorials and player-opened reference material can warrant more space. Explain the exception using a screenshot and the task. A compact control can still be part of an oversized group.

## Choose the smallest interaction that works

| Player intent | Prefer | Keep visible |
| --- | --- | --- |
| Perform a frequent action | Direct icon and short verb | Cost, target, pending or blocked state |
| Pick one of two frequent modes | Paired choices if they fit | Current selection, distinct from keyboard focus |
| Set one value from several | One labeled picker such as `IconSelect` | Selected value and units |
| Start one of several occasional commands | One named menu button, such as “Connect ▾” | Group purpose, then explicit command names inside |
| Switch between related tasks | One row of peer tabs | Active tab and shared site context |
| Inspect optional detail | Disclosure with a useful summary | Current status, shortage or count |
| Compare alternatives side by side | Aligned rows or a compact catalog | Differences that determine the choice |

A dropdown is appropriate when the player needs one of several choices at a time. Avoid forcing a player to reopen it to compare values. A picker changes a value. A command menu performs an action. Never start construction, move stock or spend on focus, hover or arrow navigation. Keep immediate recovery, cancel and commonly repeated actions out of overflow. Restore focus and any unsent draft when closing.

## Visual language

Use [BuildingInspector.vue](../src/views/gui/BuildingInspector.vue) as a reference for existing surface colors and selected states. Inspect the nearest shared component before writing CSS. The values below describe the visual family and provide defaults for new controls. They are not a request to restyle existing screens.

| Element | Default treatment |
| --- | --- |
| Surface | Deep navy `#102331`, light text `#e3f0f7`, secondary text `#bcd3dc`. Use a single panel boundary over terrain. |
| Interaction | Dark blue control `#18394c`, teal selected fill `#24596b` with pale cyan edge `#89e3e7`. Add a persistent non-color cue. Distinguish focus, selection and activation. |
| Spacing | 4 px within a tight pair, 8 px between controls, 12–16 px between task groups. Align edges. Prefer spacing to a new card. |
| Type | Use the existing UI font. Start at 16 px for a section title and 14 px for essential labels. Reserve smaller text for secondary data. Check zoom, wrapping and contrast against terrain. |
| Actions | Start at 44–48 CSS px high for ordinary touch controls. Preserve a 44 × 44 hit area. Use a roughly 20 px glyph with a short label. Distinguish destructive actions by words as well as color. |
| Icons | Reuse `WorldBuildIcon` for commands and `ResourceItemIcon` for items. Match glyph, label and outcome everywhere. Use icon-only controls for familiar meanings with accessible names. |

## Rewrite the interaction before polishing it

- **Copy.** Replace a paragraph explaining that construction cannot proceed due to insufficient stock with “Need 2 Iron” and a relevant action such as “Show sources” if available. Preserve any real charge or loss warning.
- **Toolbar.** When a row of infrastructure tools crowds out the worksite, compare direct access with a single “Utilities ▾” command menu. Keep the active tool and exit visible. If switching is constant, try a compact strip instead.
- **Status.** A short readout such as “8/8 · Iron + water” belongs near the scanner action. Reveal the longer survey report on demand. Avoid making the player scroll past settings to discover whether a scan worked.
- **Repeated action.** Several large equal-weight cards showing a quantity, a description and the same action can become compact selectable rows and one contextual action. Preserve one-tap repetition if it is the main loop.

The design draws on [progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/), [button hierarchy](https://carbondesignsystem.com/components/button/usage/), [game text readability](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/101), and the W3C patterns for [command menus](https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/) and [listboxes](https://www.w3.org/WAI/ARIA/apg/patterns/listbox/). See the [audit notes](GAME_UI_AUDIT.md) for research, workflow and examples from play.
