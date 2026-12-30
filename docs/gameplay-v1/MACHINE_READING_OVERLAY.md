# World-associated machine readings

The machine readout used absolute positioning relative to the narrow gameplay action dock. Its wider card was clipped into the Field Auger settings. This was reproduced with the actual machine-readout branch, rather than only a cooldown action row.

Machine and residence readings now teleport outside the dock and project the current engine-space hit. The shared world-label layout places the card beside that point with a leader. Viewport, guidance, movement and tool regions constrain its width and scrollable height. Quest notices use their existing obstacle/defer mechanism to yield to the readout; queued events retain their visible lifetime.

The hit point is transient, copied from the current ray pick, and cleared with the target. No saved coordinates, terrain, resource ledgers or payment rules change.

## Player task

- Why now: adjust the auger while understanding the aimed machine's current blocker.
- Next outcome: choose the working radius or supply the machine, then resume work.
- Why separate surfaces: tool tuning stays in its fixed HUD; the target reading belongs beside the structure. No additional input, tab or confirmation is added.

The repeated path is choose radius → collapse → reopen, three actions. First use from collapsed adds one opening action. Browser evidence records the initial state, trusted click count, touch pointer releases and the separate compact swipe; compatibility-click suppression can make click counts differ from physical taps. Q unlock is recorded separately only when pointer lock is active. Fixture equipment, machines and camera setup are excluded. The radius changes immediately and survives collapse/reopen; it remains session state. Existing invalid-value/clamp unit tests cover recovery. Inspecting the readout leaves pack contents unchanged. Mining, paid construction and world undo are outside this UI check.

## Verification

`playwright.tool-layering.config.ts` covers Chromium desktop, 390px touch, 320px compact and landscape, plus Linux WebKit tablet emulation. Tests exercise cooldown, blocked terrain, machine, instrument and residence readings, busy notifications, real rendered machine meshes, projected-anchor equality and off-centre camera framing. They assert whole-card bounds, no tool/notice overlap, unobscured radius input and unchanged pack inventory. Fixture-only captures are separate from actual-game captures.

A WebKit regression prevents a touch release followed by its mouse-style compatibility click from activating a control twice. Genuine later mouse/pen presses and keyboard activation remain independent.

The notification regression also verifies a no-room reading defers its quest for 20 seconds, then gives it its full visible lifetime after the reading closes. Physical iPad performance and broader resource progression are not certified by these checks.

Qualified Flow/build-loop notification grouping, quest destinations and timers are preserved. The integration adds only the floating-readout obstacle/defer selectors to that notification component. The combined five actual-game profiles passed a fresh review.

Evidence is retained locally under `playtest-results/tool-overlay-layering/`, outside the commit.

Independent Astra review: **Pass** for the bounded tool/readout task across desktop, WebKit tablet, phone, compact and landscape. The review inspected rendered default/busy/escape states, three whys, physical input counts and six-row visual inventories. Final relevant units after notification integration: 47 passed. Browser coverage: all five actual-game profiles passed; corrected WebKit fixture setup passed both affected cases. Failed predecessors remain separate in the evidence.

Known adjacent debt: the unchanged 54px desktop action face exceeds the ordinary density guide. The compact progression hit strip overlaps part of the empty-hand hotbar and was reported to the XP coordinator. This is not an all-HUD approval.

The inherited console regression suite now opens the actual Building task picker instead of retired Craft/Queue buttons: 13 tests pass, retaining draft, Escape, image, configured-key and arrow-navigation checks. The full combined type check passes.
