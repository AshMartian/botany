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
