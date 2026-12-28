# Building creation journey and shared inspector

The creation catalogs use the same stable prerequisite journey: Terr-B, field power, early storage and finite water, extraction/hauling/service, foundations and colony services, then advanced industry. Affordability never changes catalog order or adds a construction lock. Resource, power, water, range and parts hints explain the next investment. Optional portable kits remain available through search and a secondary craft group.

A placed building has one shared inspector body in the walk-up console and live 3D view:

- **Operate:** the building's work; Terr-B orders, manual Craft and Queue; Terr-C surveyed targets and finite reserves; Terr-D dispatch/charging; atmospheric plants and factory bays.
- **Inventory:** explicit-site item buffers or receipt-backed tank litres. Warehouses explain their 300 m construction supply radius; other buffers do not claim that privilege. Rover cargo remains withdraw-only and subject to the existing authority guards.
- **Connections:** real wire, belt and pipe ports, per-gas outlets and water inlet selection. Spatial connections still use the scene, including existing junction split controls.
- **Manage:** identity, power/service, district transit and guarded recovery/dismantling.

The inspector aligns to the right and expands in place. 3D feature handles reuse the same body. The personal Terr-A equipment/workshop remains a personal interface. Recipe, quantity, order, selected bay and floor-pose drafts belong to the player/site UI session; changing view, background snapshots or expanding the drawer does not issue an order, move stock or erase a dirty draft. These sessions are ephemeral and do not change saved-world schemas.

Configured machine shortcuts retain their meaning inside the building interface: E selects Orders, F selects manual Craft, and the configured Power key selects Queue for Terr-B; M selects Manage. Arrow/Home/End navigate the primary tabs. Typing and icon pickers retain keyboard ownership. The drawer can collapse to its header to expose the scene on a narrow phone.

## Verification and scope

Component coverage includes explicit-site actions while a different console is active; player/site isolation; dirty order and factory draft preservation; actual paid crafting; full-pack refusal; cargo/depot restrictions; charging-first visits; water source selection and legacy task focus.

`tests/e2e/building-inspector.spec.ts` is an explicitly seeded UI fixture. It switches the actual walk-up inspector into the live 3D view, preserves drafts, crafts 2 Iron into 3 Wire through the existing transaction, inspects each tab, measures targets and viewport bounds, and checks collapse/reopen behavior at desktop, phone, compact phone and landscape sizes. `tests/e2e/building-journey.spec.ts` compares the two catalogs and checks kit access and creation-dock layout.

These fixtures do not claim a fresh-save progression run, calibrated frame-rate performance or physical iPad validation. Existing save, finite geology, resource payments and terrain/map systems remain protected by the full regression suite. Screenshots and local run logs are evidence artifacts outside the source commit. Publication follows AGENTS.md's guarded local-main release workflow; a ready branch alone is not proof that it is served.

Run the focused game checks with `npx playwright test --config playwright.buildings.config.ts`. The config starts an isolated source host on 4287; use `BUILDING_QA_PORT` for another owned port, or `BUILDING_QA_EXTERNAL=1` only when deliberately testing an already-running matching source host. Use a distinct `--output` for concurrent runs. The native touch audit writes `whole-targets.json`, including real touch-event counts and every sampled control's width, height, all four viewport edges and centre-hit result across four sizes. It uses Chromium touch emulation, not a physical-device certificate.

## Bounded UX and renderer checks

Astra independently reviewed the shared drawer and its corrective captures. The native-touch audit recorded 328 control observations, including 40 observations of the two-row world toolbar, across 1280×820, 344×740, 320×640 and 844×390, with minimum size 44×44 px, no whole-viewport-bound violations, clear centre hits and nine-point sampled occlusion checks. Twenty trusted emulated touch events were recorded. See [Astra's bounded report](UNIFIED_INSPECTOR_ASTRA_REVIEW.md) for scope and limitations.

The checks caught disappearing 3D handles after collapsing a phone's side drawer, a 41 px inherited header target, a floating portrait Flow launcher overlap, and unfunded plans incorrectly marked disabled for inspection. Their fixes preserve resource payments and explicit confirmation guards.

Landscape catalog verification also exposed a delayed RGBD texture-decode callback using an already-disposed preview engine. The recorded engine was the gallery engine, not the main world renderer. The gallery now reuses a single idle preview context: released exhibits still dispose, observations disconnect, and scheduled preview frames cancel when empty. The page retains this one context for later catalog use. Lifecycle tests cover reuse, absence of idle rendering, and release of exhibit references; this is not a device or memory benchmark.

Final source checks covered all eight unique building-interface browser cases, including repeated landscape catalog verification after the renderer correction. The two previous landscape runs reproduced the exception; both corrected repeats passed and their diagnostic event lists were empty. Desktop/touch catalog order, optional kits, paid manual crafting, explicit-site inventory guards, 3D feature transitions and draft persistence passed. The full regression run passed 1,766 tests with two existing opt-in skips; subsequent targeted tests covered the additional accessibility, gallery and phone-label fixes. Types and scoped lint passed. The guarded publisher performs its own immutable full-suite/build check before integrating or serving this branch.

The qualified excavator/terrain release `f146759` reached main during publication. This branch subsequently merged it, retaining both the new backhoe work callbacks and the atmospheric ledger. Terrain, navigation, excavation service, backhoe model and construction-camera source remain identical to that newer main baseline. The inspector now explains saved fractional regolith and distinguishes five-second bucket strokes from ten-second ore cycles. The rebased combination passed types, 126 focused tests (plus two existing opt-in skips), the cycle-readout regression, and fresh landscape catalog/native-touch checks before resubmission.

The final responsive correction follows the existing toolbar layout offset so a two-row phone toolbar cannot overlap the drawer. Weighted primary tabs keep full labels on one line. The audit now includes every top-level world-tool button and a text-line assertion, in addition to the inspector's dimensions, bounds and nine-point hit checks.

The rebased immutable publisher validation passed 1,785 tests (two existing opt-in skips), the production build and Chromium PWA checks. Integration was then explicitly refused because the canonical checkout contains another task's uncommitted edits in seven overlapping files, including WorldBuild and WorldStation. Those edits were neither staged nor discarded. At that attempt the branch stayed isolated and the served local-main game remained `f146759`. Later scoped UI corrections retain their own source checks and gameplay evidence.

## Approved release reconciliation

The user authorized preserving the seven overlapping shared-checkout files in ordinary checkpoint `96cebcc` (`codex/shared-ui-wip-checkpoint`). This is a recovery checkpoint, not a release of the unfinished relocation and storage prototypes. Only those seven paths may be temporarily returned to their committed main versions for the guarded publisher. Their reconciled working changes are restored after publication; unrelated tracked and untracked work stays untouched.

The release candidate also merges qualified main `d648374`, retaining its live terrain maps, material seams and quest journal. The sole merge conflict selects the current quest-journal shortcut in the creation dock while keeping the prerequisite catalog order. Navigation, map, terrain, rover and construction-camera source match that main baseline. The recovery manifest, original file hashes and resolved working copies are retained under `playtest-results/unified-inspector/reconcile/` in the canonical checkout.

The first approved UI release was integrated and served as `0a77150`; all seven working files were restored and all 38 unrelated modified files retained their hashes. Public desktop verification passed. Its strict compact touch check additionally exposed the retained quest journal's 100%-width content-box border extending one pixel outside each side of the screen. The corrective change uses border-box sizing, with a real-browser regression for normal and expanded journal bounds. Original public failures remain in the evidence archive; bounds tolerances were not relaxed.

## Compact title actions and connection navigation

The common title bar now offers icon-only Configure in 3D and Close, using 16 px glyphs inside 44 px targets. Separate minimize/maximize controls are removed from building inspectors and connection editors. Configure exposes the 3D feature handles; selecting a handle restores the relevant controls.

Wire, pipe and conveyor editors share the same Back control to the left of their title. The UI-only history returns to the original walk-up inspector, selected 3D building, feature port or prior line editor, retaining tab, quantity, recipe and branch drafts. Escape follows the same route after inner pickers consume it. Leaving an unfinished connection does not commit its quote or move resources. The desktop and compact-touch fixtures cover all three connection kinds and each entry path, with unchanged stock, inventory and saved lines.
