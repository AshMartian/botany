# Pioneer flight UI audit · 31 December 2026

**Independent Astra verdict: Pass.** The separate auditor reviewed normal-input captures, reports, code and new files. It stayed read-only and ran no second browser. One QA owner operated all trials. Final follow-ups appear below. The combined candidate includes local main `feb3a120`; source hashes and dirty state are in each run's provenance.

## Evidence

Evidence is retained locally under `playtest-results/colony/`, outside commits.

| Run suffix after `pioneer-orbit-` | Observed coverage |
| --- | --- |
| `orbital-02` | 21 checks: full-tank launch, independent apsides, stable coast and reload. |
| `map-01`, `map-02` | 8 desktop and 10 touch checks: automatic fit, persistent drag, Fit trajectory, free preview selection, portrait/landscape. |
| `touch-03` | 17 checks: shortage and disabled action visible immediately; disclosure reveals nine readings. |
| `stick-04` | 20 checks: concurrent stick/throttle and stick/roll, neutral release/cancel, orientation, takeover, landing and reload. |
| `camera-01` | 14 checks, six native Chase/Orbit/Top views at 844×390 and 390×844: entire horizontal hull clear of controls. |
| `return-04` | 9 checks: entry, braking, 0.485 m/s controlled contact, 8.8% fuel, stairs exit and persisted landing. |
| `click-03` | 8 checks: trusted click during the periodic save, exactly one service call, queued acceptance, manual coast and fuel retained on reload. |

Earlier limited, upright, tilted and interruption runs establish reserve stops, atmospheric motion, empty-tank impacts and resets; they are distinct from combined-source repetitions. Prepared and retained saves do not establish fresh-save orbital industry. Physical mobile hardware and gamepad operation remain unverified.

## Three whys and measured inputs

Counts begin after boarding and exclude fixture setup and polling. There is no typing, Save or Apply.

| Task | Immediate decision → next outcome → reason to retain each step | Measured path |
| --- | --- | --- |
| Inspect orbit | See the path → decide whether to burn → automatic fitting removes arbitrary preparation. | Earlier edge-on line required repeated drags/zoom. Now M or one Atlas tap opens a fitted path. One optional drag, one Fit trajectory to recover, one Close. |
| Compare burns | See cost/apsides → choose propulsion → free selection and a separate paid command have distinct purposes. | Picker open → option: two taps per change. One execute click. Optional disclosure open/close: one each. Closing without executing preserves fuel. No required scroll to shortage/action. |
| Recover from shortage | Understand disabled launch → retain control → visible cost/remedy needs no dismissal. | At 30%, 27.7% estimated burn +10% reserve displays ≥37.7%. One Close and one Exit if parked. Limited guidance stops with manual thrust available. |
| Steer | Proportional simultaneous input → free the other thumb → no added mode or confirmation. | Four pitch/yaw buttons become one continuous left drag. Concurrent right roll hold or throttle gesture. One Cut. Opposite signs repeat; release/cancel neutralizes input. |
| Take over | Correct guidance → return to manual → the same toggle reverses it immediately. | Autoland → Autopilot on to disengage → Cut → Autoland to retry, one action each. Atlas Take manual control exists; that alternate native click was not exercised on final source. |
| Change view | Keep vehicle visible → retain spatial control → cycling replaces three competing buttons. | Three taps: Chase → Orbit → Top → Chase. Orientation preserves controls, no save. |
| Land/leave | Brake before selecting a pad → resume walking → automatic phases and deliberate exit have distinct purposes. | One Begin deorbit after selection. Return-04 recorded two Autoland attempts, then automatic braking/descent. One Exit, automatic persistence and one QA reload. The first click was investigated separately. |

## Visual inventory

Dimensions below are screenshot estimates except the measured hit areas.

### Atlas and maneuver inspector

| Inventory | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Four immediate values, two-line shortage, four-word disclosure, nine detailed readings. Repeated legend/prose removed. | Keep assumptions in disclosure. | Maneuver, values, shortage, command, optional data. |
| Buttons | Picker ≈288×52 desktop; wrapped constrained picker ≈240×55. Other controls ≈44 px high. | Keep wrapping to preserve altitude/atmosphere distinction. | Content-sized execute/recovery. |
| Stacks | Three maneuvers behind one picker; details behind one disclosure. | Keep two selection taps for distinct paid operations. | No nested modal or generic confirmation. |
| Navigation | Fit trajectory, Locate shuttle, Close; no competing tab row. | Keep distinct framing, locating and exit. | Stable verbs and M/Escape. |
| Space | Header ≈95/800 desktop, 55/390 landscape, 120/844 portrait. Sidebar ≈26% desktop/33% landscape width. Both apsides fit. | Keep one scroll region. | Disclosure scrolls into view; globe drag remains intact. |
| Noise/reuse | Existing OrbitalMap, PlanetRenderer, IconSelect and pixel scaling. Cyan coast, dashed amber plan, Ship/Ap/Pe. | Keep; edge-on clipping and duplicate key fixed. | One footer key and bounded layer; hide unrelated orbital preview during landing. |

### Flight HUD, steering and camera

| Inventory | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | Four telemetry headings, one phase/target, delta-v/reserve line. Restoration message has 12 words and wraps in portrait. | Keep specific state feedback. | Waypoint, active phase or measured contact. |
| Buttons | Measured stick hit diameter 99.83 px landscape/112.31 px portrait, Roll 44×44, throttle 144×44 or 202×44, Cut/Full ≈45×44. Centers hit. | Keep large analog target; smaller thumb face is inside full hit area. | Transparent left stick, right throttle and Roll pair. |
| Stacks | Four old attitude buttons removed; two thrust shortcuts and two roll buttons remain. | Keep concurrent inputs direct. | One stick plus propulsion/roll pairs. |
| Navigation | Five commands airborne, six parked. Exit wraps on constrained landscape. | Keep functional commands rather than peer tabs; Exit only on ground. | Mode, assistance, landing, Atlas, camera, parked exit. |
| Space | Panel ≈215/390 landscape and 330/844 portrait. Dense because instruments and simultaneous inputs must remain available. Full hull stays above it in three views. | Retain hit areas and world visibility; this justifies the density exception. | Protect world viewport from controls/notices. |
| Noise/reuse | One FlightHud, existing navball/thrust controls, one transparent overlay. Stick/roll disappear during guidance. | Keep. | Manual takeover restores the same positions. |

### Landing and contact

| Inventory | Observed evidence | Keep/change | Proposed layout |
| --- | --- | --- | --- |
| Text | One braking/descent cue, reserve-in-use feedback, then “Touchdown · 0.5 m/s.” Reserve stop explains available manual thrust. | Keep outcome and speed. | Measured contact replaces phase. |
| Buttons | Same≈44px controls; Exit appears in ordinary command group. | Keep. | No acknowledgment step. |
| Stacks | Braking, survey and descent require zero further taps. | Keep automatic sequencing. | Manual takeover stays available. |
| Navigation | No new screen. Atlas Autoland replaces unrelated maneuver selection. | Keep. | Fuel remaining, descent budget, Take manual control. |
| Space | Return-04 shows entry horizon, braking, loaded ground and stairs. Stick-04 shows full parked vehicle. | Keep subject focus and terrain handover. | Resume ground actions after exit. |
| Noise/reuse | Landing suppresses unrelated estimates/amber preview; shared HUD restores on takeover. | Keep one readout. | One outcome notification. |

## Corrections and limits

Fixed during review: launch command below prose, stale parked impact forecast, ambiguous Return labels, repeated/hidden path key, active-versus-preview confusion, launch-frame heading, edge-on/clipped paths, small markers, amber hiding cyan, hidden horizontal hull, left-side throttle, negative zero, and unrelated orbital estimates during landing.

Return-04's first Autoland attempt at about 4 km did not engage; its second at 2.2 km succeeded. A real periodic-save regression reproduced the silent refusal. The service now queues/coalesces that command, rechecks ownership/cancellation, preserves failed saves and explains other busy states. Native click-03 delivered during busy and engaged exactly once after it cleared. Native timing does not prove the earlier attempt's cause, so keep both observations distinct.

Keyboard focus through every picker state, physical-device ergonomics, gamepad input and a complete fresh-save orbital economy remain unverified. Construction Move/undo/redo and settings confirmations were not changed and are inapplicable. The first view remains fitted path/key, immediate values/shortage, command, then optional assumptions. Manual flight retains the ship, left stick, right propulsion/roll and direct takeover.

## Earlier flight and camera confirmation

Astra confirmed Pass after the bounded follow-ups. Native click-03 passed 8/8: one trusted click during a periodic save made one service call and entered braking about 44 ms later. Camera-02 passed 16/16: the full hull stays above the HUD in all three views and both mobile orientations; signed pitch crossing causes no camera flip, and the stick returns to neutral. Cancellation and ownership checks remain intact. No demonstrated release blocker remains.

## Combined landmark integration confirmation

**Independent Astra verdict: Pass.** The newer atlas labels exposed two issues in map-03/04: a place name touched Pe, and both paths disappeared during repeated refreshes despite the meshes existing. The failed evidence is retained. The layer now updates fixed, bounded GPU buffers and keeps its materials alive; it hides inactive paths and disposes resources only on teardown. Automatic names remain in the ground/arrival atlas and surface survey, while the piloted globe gives the coast, planned burn and apsides priority.

Astra verified frozen hashes OrbitalMap `1a2666814b81` and FlightTrajectoryLayer `8786f42cba62`, then reviewed map-05 desktop and map-06 landscape/portrait captures. Both paths remained visible in all 15 spaced repeat samples, in addition to the three initial previews. Ship, Ap and Pe are clear. Close returns to flight without an extra action. Desktop passed 11/11. The touch run completed with 15/15 including reload after the independent capture review. The earlier inventory, three whys and input counts stand. No remaining visual blocker was observed.

## Circularization command confirmation

**Independent Astra verdict: Pass.** The first Circularize attempt coincided with a periodic save and did not activate. The service now retains one selected command behind that known save, coalesces duplicate requests, recomputes eligibility and rejects stale ownership, cancellation or failed saves. The funded action stays available during checkpoints. While a command waits, the picker locks and the same action becomes Cancel maneuver; this is one optional cancellation click, without a new control or required step. Active guidance owns the displayed forecast.

Astra reviewed Circularize-02: one trusted click during the save made one service call, then activated 636 ms later. It used 0.185 percentage points of fuel, reduced eccentricity from 0.015789 to 0.006666, returned to manual zero-throttle coast and retained the corrected orbit on reload. QA logged all 12 checks before report cleanup; ten were available at the independent review's last read. The final pending Cancel label loaded after the native component request, so that label/cancellation path relies on held-promise component and service-generation regressions rather than a native capture. The prior inventory stands. No remaining demonstrated blocker was found.

## Published map cleanup integration

**Independent Astra verdict: Pass for combined draft `91da93ce`.** Two merge conflicts were resolved with one location action: Locate shuttle while piloting and Locate player otherwise. The shortened instructions stay hidden during flight. Incoming collapsed Planning water, visible risk feedback, numbered networks and removal of the duplicate location action are retained. Flight planning, camera and joystick behavior are unchanged.

Map-08 passed 15/15 including reload; 13 checks were available at the independent review's last read. Both paths and Ship/Ap/Pe remained clear in the initial preview and five spaced samples per touch orientation. Landscape cyan/amber counts were 788–797/98–105; portrait 437–445/78–97. Close returned directly to the cockpit and joystick yaw neutralized on release. The earlier input inventory stands. Native source validation passed types and 43 tests across seven focused files with unchanged deadlines. The first map-07 setup timed out before gameplay; the isolated map-08 retry extended only initial navigation and entered play in 27.9 seconds. This is emulated touch coverage. No integration blocker remains.

## Continuous mission and full-tank correction

**Independent Astra verdict: Pass for `a0be05db`.** The first continuous recording passed its gameplay checks but failed visual review: repeated 10% additions left a floating-point value just below one, and the world card offered a paid zero-gain refill while displaying 99%. The corrected transaction, common card and action share one full-tank threshold. Completed refills normalize to exactly one; near-integral readings round correctly, and a genuinely tiny remaining top-up says less than 0.1% rather than zero. The generic waypoint label no longer repeats itself.

Astra reviewed `pioneer-demo-02`'s recording, checkpoints and all 29 passing checks. Captures 14–17 show seven paid refills reaching exactly 100%, a disabled Propellant full action with no price, and normal walking through the hatch. Captures 18–29 show launch, three camera views, stable orbit, forecast paths and a saved second waypoint. Captures 32–33, taken after the real loading overlay clears, show the unobstructed cockpit, one waypoint label, 39.7% fuel and manual zero-throttle coast. The earlier six-row inventories and three whys stand; no new control or confirmation was added.

The measured desktop path used two look drags, six segmented W holds, seven E presses, one launch command, three camera changes, a two-click maneuver preview, one globe selection and one Set waypoint click. Recovery required no corrective input. The fixture supplied seven methane and 28 oxygen before Play. It demonstrates paid refuelling and flight through normal controls, ending at a saved survey waypoint with deorbit previewed only. It does not demonstrate a second landing, fresh-save fuel production or physical mobile hardware. No remaining demonstrated blocker was found.

## Combined coordinate-editor integration

**Independent Astra verdict: Pass.** After merging served main `6148b4c2`, Astra inspected `pioneer-orbit-map-09` captures 05–06, 08–09, 15–16 and 22–23. All 22 checks passed. Precise destination entry supports surveying and waypoint guidance; one optional Edit disclosure keeps that occasional task out of ordinary flight planning. Fit restores orbital context and Close restores steering. No mandatory Save or Apply was added.

The ordinary cockpit-to-preview-and-return path remains five taps: Atlas, Fit, picker, Deorbit and Close, plus globe drag and steering gestures. The landscape editor added four optional taps for Edit, X, Z and collapse, two field fills and two Enter presses: nine actual taps total. Inspect surface and Set waypoint each passed a trial tap without activation or persistence. The runner scrolled the controls into view. Action bottoms were partly clipped in 05 and fully exposed after a small scroll in 06; no inaccessible target was demonstrated.

The inventory adds two coordinate lines, two labels, approximately 116×44 px fields, a 120×44 Inspect action and a 100×44 primary Set action. One disclosure contains the two fields and paired commands. Three header actions, one maneuver picker and one execution command remain distinct. Header height measured approximately 57/390 px landscape and 121/844 px portrait. The sidebar scrolls while the globe stays fixed. Existing FlightPlan, shared picker and bounded trajectory layer are reused; both paths, Ship and apsides remain visible without competing automatic names. Earlier HUD/planning inventories stand.

Fit restored the orbit in both touch orientations. Close returned yaw control and release neutralized it. Reload showed the unobstructed ship, manual zero-throttle coast and 39.7% displayed fuel without a burn. No UI repair was required. This is a retained fixture on combined development source in Chromium touch emulation; compiled public and physical-device coverage remain separate.
