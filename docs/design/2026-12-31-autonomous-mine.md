# Autonomous Terr-C mines

Approved scope: autonomous ramp/cavern benches, a predictable spiral ramp, bulk hopper haulage, and an optional prepaid, automatically extended material lift. Preserve the home anchor, surface-only boundary, finite terrain accounting, manual Drive modes and existing saves.

The immediate decision is the mine's shape and stopping depth. The next useful outcome is Regolith delivered to the existing home output. Reuse Manage → Dig boundary for shape/depth preview; keep one explicit Start mine command because it replaces a multi-field order. Pause/resume is immediate. Lift installation spends a displayed parts budget once; browsing options never spends. Existing baseline is repeated Drive → Tracks → move → Dig → exit after every bench. Repeated autonomous work should need no menu inputs; intervention is reserved for a concrete blocker.

Implementation sequence:

1. Add validated, versioned mine settings and a compact parametric route. Add an eight-unit hopper with legacy cargo migration, partial unload and reload-safe custody.
2. Advance only onto sampled, supported floors with hull clearance; stop at requested depth or a blocked route. Dig short reachable strokes with the existing conserved terrain worker. Keep the surface opening and home foundations protected.
3. Generate spiral floors with continuous grade, retained cover between turns and a protected core. Preview route, maximum depth and estimated yield in the existing world editor.
4. Add a prepaid modular lift on the central core's access-side wall. The nearest completed landing receives hopper loads; physical parcels travel upward to home. Extension cuts a real shaft, spends reserved sections once, pauses for missing terrain/power/capacity, and shares the machine's powered throughput. Home remains the connection point for player conveyors.
5. Validate geometry, custody, partial/full buffers, pause/manual takeover, failed saves, worker waits, reload, range/depth stops, support and route obstructions. One QA owner plays normal controls with declared fixtures, reviews 3D captures and reload evidence on desktop/touch and contrasting terrain. Independent game_ui_auditor reviews rendered states, input counts and recovery before ready submission.

No unlimited excavation promise: the configured depth, terrain storage limits, survey/loading and support checks remain explicit stopping conditions. Paid parts remain reserved across interruptions. Never award terrain from a plan or preview.
