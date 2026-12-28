# Action feedback, held input and compact resource captions

Accepted world actions briefly glow and display the existing shared cooldown as a background fill. The fill animates continuously; its numeric label updates every 100 ms. Normal actions retain the 500 ms shared cooldown and shovel/pickaxe actions retain 675 ms. Handler busy, contact, range, resource and durable-payment checks remain authoritative. Rejected inputs do not start feedback. Reduced-motion users get a stepped fill and a shorter highlight.

F/E/Q and remapped action keys, touch, mouse/pen action buttons, and focused button Space/Enter can be held. The latest held action retries at cooldown completion, independently of browser key repeat. Each physical key or pointer owns its release. Pointer movement cancels its hold; pointer-up is observed at the window even if an action opens a different UI. Menus, blur, hidden documents, tool/mode changes, removed handlers and changed targets release holds. A terrain tool keeps its intent while an asynchronous strike is pending or its resource quote changes, preserving the original Flatten stroke grade. A contextual command whose meaning changes requires a fresh press. A busy scanner waits for its current survey to finish before becoming eligible again.

The tooltip stays mounted through a pending strike, so the executing button, glow and countdown do not disappear while terrain is being saved. The compatibility-click guard also covers explicitly handled mouse/pen holds; a newly opened control under the release point is not activated a second time. Ordinary mouse, keyboard and fresh pointer input remain independent.

Tablet trackpad look accepts both primary and right-button drags. A right-button tap cannot issue tap-to-walk. A fresh press resets an abandoned mouse gesture, so a missing release or lock transition cannot poison the next drag. The real look surface stays usable when keyboard movement hides the touch thumbs.

## Resource captions

World actions can provide `displayText`, `resourceItemId` and a signed `resourceDelta`. Providers retain their complete action text for accessibility and gameplay validation. The HUD uses the same `ResourceItemIcon` and item definitions as the inventory, rather than guessing filenames or substituting words in rendered text. The resource icon occupies the caption; gains use a green signed badge at its upper-right corner and costs use an amber negative badge. A two-character value is circular; longer quantities can widen without clipping. The main caption contains no dot separator or resource-name line break.

Shovel quotes, soil, unaffordable Raise, natural-resource mining, ore/Regolith drops and polar ice use this presentation. Exact deltas are shown only when the provider knows them; estimated mining output and remaining ice stock retain their original meaning. Root-risk warnings and soil quality remain secondary text. Images do not start native dragging or long-press context menus.

## Verification

Focused units cover cooldown cadence, 100 ms labels, held-key release through editable fields, cancellation and cleanup, independent touch pointers, legacy and modern compatibility clicks, trackpad recovery, resource metadata, terrain/contact safety and unchanged material accounting. Browser cases use isolated owned-tool fixtures: they exercise the actual rendered shovel-contact gate, terrain mutations and inventory awards, without claiming a paid crafting/progression run. Both touch and keyboard must produce multiple real scoops, then stop after an in-flight strike settles. Narrow portrait checks verify the real inventory icon loads and the caption stays on one line.

Mixed-input browser checks observe actual camera direction after WASD, left/right clicks, drag-look and touch transitions. The four-finger regression verifies cooldown-spaced scan attempts while the action finger is held, continued joystick movement, pinch without rotation, and no further activation after release. Existing inventory dragging, empty hands, compact HUD geometry and UI-opening click protection remain part of the regression checks.

Evidence is retained under `/tmp/action-feedback-qa/`. Earlier failing/interrupted probes are retained separately from final replays. The broad inventory/layout scripts can exceed their normal hardware-oriented deadlines under the bundled software renderer; private replay copies change only their timeout to 300 seconds and disable trace capture, preserving every assertion and screenshot. These are functional Chromium emulation checks, not physical iPad/Safari or performance measurements. Publication follows local main and the standard 4175 checks; the separate 4174 game is preserved.

## Confirmed completion and wider spacing

Resource providers now report their own completed, durable inventory changes through an optional typed callback. Regolith reports after native geometry/payment succeeds, deposits report accepted grants, loose piles report only the accepted portion, and polar harvests report actual stored units. A preview never triggers the completion pulse. The confirmed amount temporarily replaces the quote, and a new completion sequence restarts the pulse on every held-action success. Failed saves, missed strokes, zero changes and callbacks from a disposed game cannot create a completion badge. Inventory changes elsewhere are not inferred as action results.

Stable resource intents and target IDs keep receipts attached to their operation, even when a caption changes to Need or the remaining stock changes. A short read-only receipt preserves the result when a pickup disappears; it cannot be activated as another world action. Receipts expire after one second, have bounded storage and are cleared with the scene. Reduced-motion settings use a static completion outline.

Action rows now fill their available content width, including desktop buttons. Wider layouts distribute the caption and resource icon across that width, increase spacing and icon size, and keep the shortcut/countdown at the leading edge and the resource icon at the right edge. Phone rows retain compact sizing with a larger text/icon gap. Browser checks cover real repeated gain receipts, an actual Raise debit, and full-width geometry at 1280 and 1920 pixels. The inventory quantity at each observed completion must match the badge delta. These remain functional Chromium emulation checks, not physical-device performance claims.


## Shortcut-first action rows

Action rows follow keyboard shortcut, action name, then the resource or action icon at the far right. The name takes the flexible space between them at phone and desktop widths. Touch-only rows omit the unused keyboard slot; a running cooldown uses the leading slot for its numeric timer. Resource completion badges remain attached to the icon, including signed consumption, one-second receipts and repeated held-action pulses. Generic command icons follow their labels as well. No interaction, feedback clock, resource accounting or hold behavior changed.

Focused component checks cover DOM reading order, touch keyboard detection, countdown restoration and a committed resource amount. Gameplay replay covers touch hold receipts and an actual Raise debit, with shortcut-first spacing at 1280 and 1920 pixels. Evidence is retained outside the checkout under `/tmp/action-row-qa/`; this is functional Chromium emulation, not a physical-device performance measurement.
