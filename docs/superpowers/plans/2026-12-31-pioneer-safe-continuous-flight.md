# Pioneer safe continuous flight

The player requests continuous physical flight from departure through orbital travel and landing. The earlier assisted transfer must be removed from flight commands. The pending release is superseded until this milestone is verified.

## Required behavior

- Preserve the requested waypoint and resolve a separate safe landing target nearby. Display that target as a green shuttle marker in the atlas and over its actual ground footprint.
- Prefer an available, supported landing pad near the waypoint. Occupied or otherwise unavailable pads must not be selected.
- Audit landing guidance, cancellation, failed terrain loads, rejected clearance and failed saves. An abort must preserve live position, velocity, pilot ownership and controls; it must not restore an old departure pose or strand the robot under the ship.
- Search nearby safe alternatives and explain any inability to land. Use measured slope, footprint support, obstacles, stability and finite braking/landing fuel.
- Configure leg/fin pylons that anchor into terrain. Establish slope and toppling limits through physics and normal-input trials rather than assuming a visual slope is safe.
- Keep the ship visible throughout real ascent, coast, deorbit and descent. No geographic teleport or progress animation may substitute for powered or ballistic movement.
- Reuse the available lower-resolution global height data for a curved terrain globe and bounded altitude-dependent detail. Keep fine edited local collision authoritative near touchdown, with no destination snap.

## Verification

One QA owner reproduces the reported failed-landing recovery and tests normal controls, alternative-site selection, pad preference/occupancy, fuel conservation, slope limits, abort/retry and reload. Prepared fixtures remain distinct from funded fresh-save claims. Preserve failed evidence and the existing intro-to-orbit recording. Independent Astra review covers both markers, continuous flight/terrain transition and touch layouts before a new Ready commit. All heavy checks use host admission; production promotion and a disposable-save public check complete the milestone.
