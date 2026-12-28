# Portrait thumb actions and independent touch input

The mobile portrait action column now ends 8px above the actual touch-action stack. Jump alone, Stop walking above Jump, safe-area changes and orientation changes use the measured control bounds. Tool settings and target actions remain children of one flowing parent. Settings shrink and scroll above the action block; scrolling long scanner settings leaves the target actions at the same thumb position. The 44px settings header remains visible. Landscape retains its existing upper-right action layout and low thumb controls.

The compact Map/Menu handle, optional local map, labelled navigation, tool belt and hotbar removal fix remain in place. Opening navigation collapses touch tool settings; expanding settings closes navigation. This keeps the short portrait viewport usable when either panel needs space.

A held joystick finger is independent of contextual actions, tool settings, Jump, belt selection and look-area pinch. Context/settings/belt buttons own touch pointer IDs locally, including nonprimary pointers. They activate on an unmoved release, cancel moved/cancelled/stale gestures, and retain keyboard and real mouse activation. Inventory-mode belt dragging and removal retain their original input path. World actions still use the crosshair service's eligibility, current-target and cooldown checks.

A handled touch can reflow or replace its source before the browser emits a compatibility click. A short-lived document capture guard suppresses only that handled touch click; it dispatches no actions. It matches pointer IDs, uses a coordinate fallback for legacy touch clicks, consumes the matched record, preserves other fingers, clears a reused identity on fresh pointer-down, accepts keyboard/actual mouse input, and removes its listeners after expiry. It survives source unmount. The local action owners also cancel pending touches on blur/visibility loss and tolerate refused pointer capture.

## Gameplay proof

The real CDP sequence keeps a joystick finger held while an action finger presses the actual Nearby scan world-action button and two further fingers pinch the look area. It verifies four distinct pointer-down/up IDs, action release before joystick release, exactly one scan invocation, continuing movement, zoom without rotation during pinch, resumed one-finger look, unchanged terrain and no unintended navigation. Scan completion is separately constrained by gameplay: the test accepts charge 7 after completion or charge 8 only with the exact existing movement-cancellation status. Loading, persistence or arbitrary error outcomes are rejected. The stationary paid-survey regression covers charge spending and persistence.

Additional real touch sequences change Shovel mode, hold/release Jump, swap belt tools and choose empty hands while the joystick remains moving. The existing primary-tap belt regression still verifies item/slot conservation, inventory removal and touch dragging. A validated world-action fixture opens the real discoveries UI and places its close control at the old action point; the new UI stays open with one activation. Unit tests separately dispatch a retargeted compatibility click after source removal and prove it cannot activate the new component, while a different finger, keyboard and mouse remain usable.

CDP `touchEnd` lists contacts being released. The tests verify emitted pointer IDs; an earlier diagnostic mistakenly released the joystick instead of the action finger and is not counted as evidence. Correct native-only probes demonstrated missing nonprimary clicks for world actions, settings modes and belt tools before the local handlers were added. Diagnostic evidence is retained under `/tmp/mobile-portrait-native-red/`.

## Layout and evidence

The layout matrix uses 390×844, 375×667, 768×1024, 1024×768 and 844×390 with five belt tools, Stop walking, two target actions and long scanner status. It checks collapsed UI, local map, navigation and expanded settings. Assertions use actual rectangles, action-to-thumb clearance, readout/belt/joystick intersections, 44px controls and target reachability. After scrolling the settings body, the target block's bottom must remain unchanged and 7–10px above the measured touch stack.

Screenshots are emitted under `/tmp/mobile-portrait-layout-final/compact-mobile-hud-compact-b6b16-tions-and-clear-thumb-space/`, including `390x844-settings.png`, `375x667-settings.png`, `768x1024-settings.png` and `844x390-settings.png`. Readable input traces, survey outcome and UI-opening proof are preserved under `/tmp/mobile-portrait-final-traces/`; the complete four-case JSON report is `/tmp/mobile-portrait-input-replay.json`. These are emitted by `tests/e2e/portrait-multitouch.spec.ts`. QA images and caches are not committed.

This report describes the source candidate. Production publication and actual-host follow-up belong to the normal local-main release process. Chromium touch emulation is not physical Safari validation or a calibrated performance result. The separate 4174 game is unchanged.

## Combined-main preservation

The candidate retains the live terrain-map worker, refinement, markers and footprint code, and the incoming FieldSurvey implementation. The compact drawer includes the current Quests entry. Guidance measures the compact handle rather than the expanded right drawer, so left-side guidance remains clear of the movement thumb. Eleven affected browser cases passed after integration, covering input/layout, the quest journal and persistence, map markers/waypoints and worker rendering/cache behavior.
