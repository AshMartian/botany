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

## Acceptance evidence

Implemented receiver-owned work/stock/overflow hooks, current/next-batch room protection, held unmet demand while paths are busy, virtual fairness clocks for new outlets and direct timers, and causal waits. Unknown runtime capability classes participate without blueprint switches.

The demand suite contains 70 cases, including a 32-case scarce-stock layout sweep. Headless production covers ore-first Silicon refining into a Wafer queue; input preservation, capacity, Keep, priority, late work, in-flight queue edits, targets, storage loops and reload are covered. Deliberately opposing storage routes may circulate stock; finite capacity and conservation are verified rather than cycle suppression.

Natural-time prepared colony trials pass: compact desktop 16 checks, separated desktop 18 checks, and rotated390×844 touch 16 checks, all with zero page errors. Two differently queued Replicators each consume only their inputs; 2 batches produce 6 Wire and 4 Wafers from 4 Iron and 4 Silicon while 5 Regolith remain untouched. Wrong-stock recovery takes 4 measured desktop clicks or touch taps and needs no replacement order. Completed queues stop intake. Reload preserves routes, stock, queues and ledger, then another Wire batch consumes exactly 2 Iron. Actual out-of-range power plans reject and cancel without spending; normal paid relay construction recovers. Distances 14.142 m and 22.361 m, varied rotations and real terrain height changes were inspected in 3D.

Independent rendered-first UX review passes desktop/touch, including its three whys, six-row visual inventory and measured inputs. Same-row reasons, neutral expected waits and compact reset actions preserve the rapid flow. Paused queues and upstream outage explanations retain code/regression evidence rather than separate live captures. All failed driver trials remain separate retained artifacts. These are fixture-funded feature experiments, not fresh-save economy, optimal-strategy or physical-device performance claims.

After merging lighting, active-hours, shared UI and autonomous mining from local main, types and 375 tests across 15 suites pass; 12 QA contract/options/lineage tests pass. A normal-input touch continuation on the merged game also passes another Wire batch, stopped intake, durable reload and zero page errors. Normal publisher verification is recorded in the final evidence handoff. Canonical unpublished drafts and backups remain preserved; no overlapping release paths were found.

Full reports, screenshots, saves, traces, video, provenance, archive checks and the independent UX review are retained outside Git at `/mnt/sammy/code/Terraform-Together-worktrees/.qa-evidence/conveyor-demand-20261231-kqyx6u86/`. Root is the sole gameplay QA owner.

## Coordinated resource pause

Subsequent local-main releases introduced factory streams and harvest/freshness features. The task reconciles those at 51530319 while preserving their behavior through generic preferred-cargo, retained-input and explicit-input hooks. Source preferences are scoped to one source/destination/path so they cannot override outlet priority or work-before-overflow. Receiver preferences leave independent base inputs eligible. The 70-case demand suite, 318 other related tests, 13 QA harness checks and the type check pass; the final assertion-only correction is included with this handoff.

The Ashbox resource coordinator requested stopping all heavy QA before the final touch continuation completed. All owned browser/Vite/test jobs are stopped, and touch14 is retained as intentionally interrupted. Prior compact/spread/touch acceptance and merged13 remain passed. Local release and external push remain pending coordinated resource admission and final merged-game/publisher verification. No ready submission is queued for this draft; canonical main and served 4175 remain 9d2fe53c. Preserve this task worktree and evidence while paused. Incident owner record: `/home/ash/.local/share/terraform-qa/resource-incident/owners/01a2c2dd-678b-7483-8a3c-8289060466b8.txt`.
