# Conveyor demand balancing — 2026-12-31

Authorized scope: generic conveyor demand policy, bounded queue buffering, truthful waiting reasons, and experiments across factory arrangements. Root owns all gameplay trials; an independent UI reviewer examines evidence before release.

## Hypotheses to test
1. At equal player priority, active factory work should receive needed materials before untargeted storage overflow.
2. A finite queue should request at most its current and next batch, never ingredients for nonexistent work. Paused work and dedicated internal inputs must not create external demand.
3. Produced outputs remain available until downstream demand or storage space exists. Inputs reserved for local work must remain protected.
4. Storage targets replenish a minimum; ordinary storage is finite overflow, not infinite physical capacity.
5. In-flight promises, Keep settings, explicit priority, filters and weighted fairness remain authoritative. Queue edits and reloads never lose or duplicate cargo.
6. Waiting explanations distinguish missing output, satisfied demand, reserved stock, blocked paths and full destinations.

## Experiments
Record baseline and candidate source IDs, initial stock/layout, elapsed time, outputs, incoming cargo and any blocked explanation. Keep all failures. Headless engine sweeps validate accounting and edge cases; prepared live colonies validate normal controls and natural-time movement. Neither implies a funded fresh-save strategy result.

Cases: warehouse/work competition; distinct replicator recipes fed from shared stock; refinery co-products; finite/repeating/paused queues; late receiver; current/next batch transition; Keep and priority changes; unequal fork weights; full storage and recovery; power loss and recovery; queue edits with cargo in transit; storage loops; save/reload. Exercise compact, rotated/staggered and separated factory layouts and actual connection boundaries.

## Delivery
Implement only observed/covered fixes using runtime capability hooks. Run types, relevant regression suites and natural-time colony trials. Review UI default, busy and blocked states on desktop and constrained touch; independent rendered-first audit. Merge latest local main, preserve overlapping drafts, ready commit through the normal publisher, verify merged and served revisions. Retain compact evidence and disclose any unverified claims.

## Current evidence and remaining gates

Implemented receiver-owned work/stock/overflow hooks, finite queue lookahead with current-work room protection, held unmet demand while a route is occupied, virtual fairness clocks for newly active outlets and matching direct-timer fairness, and causal waiting explanations. Unknown runtime capability classes participate without blueprint switches.

Type check and 541 related tests pass. Initial engine cases reproduced scarce stock diverted to overflow, absent lookahead, an empty shared span mislabelled as demand, and historical fairness catch-up. Independent UI review identified and prompted regressions for paused queues, wrong-ingredient stock and downstream outage propagation.

Retained prepared colony has paid normal-input relay placement and cables/conveyors. A desktop continuation produced 6 Wire and 4 Wafers using exactly 4 Iron and 4 Silicon while all 5 Regolith remained in storage. Initial navigation/transfer-driver failures remain separate artifacts; no failed run is promoted to a pass. Further continuation, constrained touch, other layouts, independent final review and normal local publication remain required. These are feature experiments, not funded fresh-save strategy or physical-device performance claims.
