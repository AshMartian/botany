# Gameplay and controller controls audit

The prior standard-gamepad poll lived in CrosshairService, acted only on a machine glance, and sampled only eight buttons. Walking, looking, held tools, menu focus, main menu, text entry and spatial UI had no common controller route. The machine dialog ignored its opening F action after opening. Inventory and hotbar item containers were pointer-only.

The player needs to select a tool, act on a target, inspect the result and return to the same world. These are prerequisites for gathering and building. Each extra input must either choose a different outcome or protect an actual command; closing the same console requires no new decision. The implementation reuses existing action holds, button handlers, picker/tab key handlers, immediate settings, Escape dismissals and pointer gestures.

Before (code audit): keyboard console F → Escape, two keys; F → F left the console open. Gamepad machine A → menu navigation was blocked. After: F → F, or default RT → RT, two presses, with B/Escape as recovery. View toggles the pack and Menu toggles mission controls. A selects; D-pad/left stick navigates spatially; LB/RB traverses every control. Bumpers select hotbar slots in the field, including empty hands, and turn a placement both ways. RT holds actions, X uses the secondary action and Y uses the third action. The existing saved machine bindings remain intact and take priority over overlapping field buttons. For a console mapped to A, RT selects inside it and A closes.

R3 enables a controller pointer for spatial interfaces: left stick points, A clicks, LT drags, right stick scrolls/zooms. Controller gestures use each existing surface's handlers. A shared capture helper leaves the synthetic controller pointer under controller ownership while preserving native capture for real pointers. Selecting a text field opens a controller keyboard; Cancel preserves the old value, Done uses the field's existing input/change/blur path and restores focus. Quality settings and selectors still apply on selection without an added confirmation.

The global poll starts with the application and is disposed with it. It releases owned movement, jumps, tool holds, flight keys and drags on blur, hidden document, device removal, pad replacement and shutdown. Held buttons on connection cannot execute until released. Menus stop gameplay inputs. Standard mapping is required; physical device compatibility still requires attended hardware verification.

Validation and independent review results will be recorded below after the bounded browser run. This is a controls fixture, not a fresh-save economy or strategy claim.

## Review findings and repairs

The independent UI audit found and verified repairs for searchable-picker stacking and focus scope, spatial-surface pointer routing, worksite opener tracking, the initially focused closed combobox swallowing F, drag cancellation on disconnect, compact keyboard hit areas and short-screen overflow, physical input leaking through controller text entry, and Vue input/commit timing. A mounted parent plus the real QuantityControl verifies that a controller increment and keyboard Done commit the new value exactly once. A real ToolSettingsOverlay test covers controller focus and the mission menu destroying/recreating its scope. Disconnected scopes no longer block walking.

Input blocking and HUD visibility use separate queries. The pointer and tool settings retain usable controls while movement and held gameplay actions stop. B exits the tool scope; pressing D-pad Right again while its header has focus also closes it. Real keyboard/mouse input returns the HUD to its prior input mode. Text entry keeps a native Tab/Shift-Tab trap and restores the source field.

## Evidence and coverage

The standard Gamepad API is emulated; the application polls those samples through its production path. Direct fixture placement, inventory funding and explicit aiming preparation are labeled setup, separate from the controls under test. The colony runner uses normal controls to choose camera views and an inspection pin, records setup assistance, checks for developer mutations during play, and reloads the resulting save. No economy, fresh-save strategy, device FPS or attended hardware-compatibility claim is made.

Run03 passed the three browser cases at 1280×820 and 390×844, including a 320×640 keyboard capture, searchable-picker entry, Tab isolation, callsign Done, walking, pack and mission toggles, prepared console dismissal, and actual aimed-machine F→F and remapped Y→Y. Its colony report passed 15 checks, including 1.80 m of real walking, immediate quality selection, construction entry, inspector Inventory selection, structural persistence and pack reopening after reload. The trace records 41 virtual button presses including 28 traversal presses across this full fixture sequence; this is an audit traversal, not an optimized menu path. Pointer-camera setup gestures and a 600 ms movement hold are separate from button counts.

The expanded final run adds real tool-setting adjustment and same-header close, actual unfinished-worksite F→F and RT→RT, and a construction-camera drag using the controller pointer. Final results and release identity are recorded in the handoff after that run.

| Path | Observed input count and recovery |
| --- | --- |
| Console open → close | F→F or configured controller button twice; two presses. Repeat uses the same pair. Escape/B is one recovery press. |
| Pack open → close | View→View; two presses, repeated after reload. |
| Mission open → close | Menu→Menu; two presses. Settings returns through B before closing the mission menu. |
| Immediate quality setting | From the focused choice, A applies once; unchanged choices add no Save step. Focus traversal is counted separately. |
| Text editing | A opens entry, characters append through A, Done commits once; B/Cancel retains the old value. Traversal varies by string and is retained in the trace. |
| Spatial view | R3 enters the pointer, left stick points, A selects or LT owns one drag; B exits/cancels. Stick duration and drag are separate from button counts. |

## Visual inventory

The independent reviewer inspected the desktop/phone settings, searchable picker, controller keyboard, mission settings,320 px compact keyboard, and colony overview/oblique/ground, construction and inspector captures.

| Inventory row | Observed evidence | Decision and retained layout |
| --- | --- | --- |
| Text | Settings prose is at most 15 words/two phone lines; navigation instructions are optional. Keyboard draft precedes the grid. | Keep one brief purpose, bindings, status and return. |
| Button size | Phone picker faces 97×52px, bottom actions 161×44px, disclosure 44px; compact keyboard keys 49×44px. | Keep the mapping grid and 44 px keyboard targets. |
| Stacks | Three distinct commands in two device columns; keyboard characters require a grid. | Keep direct comparison and direct Space/Delete/Cancel/Done. |
| Navigation | Four inspector peer tabs, exclusive keyboard scope, existing shared IconSelect. | Retain one active layer and shared component behavior. |
| Space | Keyboard scrolls within the viewport; the inspector leaves its world target visible. | Keep bounded entry and one inspector scroll region. |
| Noise and reuse | One connected/saved status, shared selectors, focus outline, existing editor gesture handlers. | Reuse existing controls; no duplicate controller-only editor. |

The audit does not individually certify every advanced spatial editor, flight outcome or physical controller model. They share the new navigation/gesture route; representative rendered operations, input release, text/quantity commits and reload are the acceptance scope for this milestone.

Focused cab/flight controls declare their held-A behavior. Ordinary menu activation uses Enter/click without sending gameplay Space; declared hold controls receive Space down/up and release on blur. Borer and Terr-C buttons use that route, and active cabs retain their physical key ownership, including the borer's F Lower command. Component tests verify input state, hold/release and focus loss; mocked cab input does not establish a driving outcome in the 3D world. D-pad menu repeat also requires a press originating in the menu, so holding a shortcut while it opens a panel cannot move focus before release.
