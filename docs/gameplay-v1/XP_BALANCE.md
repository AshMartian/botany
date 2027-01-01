# Colony XP balance

Colony XP is both a spendable field-upgrade currency and the basis for lifetime level unlocks. Level thresholds remain 10 XP for level 2, then 12 XP for level 3, increasing about 20% per level. Spending XP still preserves lifetime level; old saves and previously earned XP are not recalculated. Bio XP remains a separate research track.

## Audit and rewards

| Player activity | Previous | New |
| --- | --- | --- |
| Gather common soil, loose iron or water | 1 per action | 1 per unit of soil or iron; water remains 1 per collection. A pickaxe taking two iron earns 2. |
| Auger excavation | 1 per granted item | 1 per regolith or other granted item; 2 per iron or silica ore. Fractional material earns XP only when an item is actually granted. |
| Manual crafting | 1 per order, regardless of size | 1–5 per paid batch based on recipe tier, equipment, input variety and ingredient count. Multiple paid batches pay the same as separate orders; the existing 100-batch cap applies. |
| Place a structure or finish a worksite | 2 | 2 / 4 / 6 for tier 1 / 2 / 3. Both construction paths use the same blueprint value. |
| New wire / pipe / conveyor | 1 | 1 / 2 / 3; editing an existing run remains unrewarded. |
| Scanner | 1 | Nearby 1; Directional 2. A scan finding previously unknown ore or water adds 2 once for that scan; repeating an unchanged scan gets no discovery bonus. The normal charge and timing costs still apply. |
| Scout launch | 1 | 1; discovery is asynchronous and no extra award is granted just for repeatedly launching. |
| Repair / battery replacement | 1 | 2. |
| Install a factory bay | 1 per installation | 3 the first time each machine type is installed in a factory. A durable receipt prevents XP from moving a fully refunded machine between slots or reinstalling it. |
| Expand a factory / construct a starter line | 1 | 5. A starter line earns this once per factory and also marks its installed machine types as credited, even after reload. |
| Collect culture / manage a garden plot | 1 | 2 for eligible committed actions. Manual flower or planter work remains 1. |
| Study flowers / splice seeds | 1 | 3 / 4, in addition to the separate Bio XP rules. Planting and harvesting individual flowers remain 1. |
| Worksite material delivery | 1 | 1 for a new construction delivery record. Buffer deposits and supply loading do not earn XP; replaying an old record and cancelled worksite deliveries remain guarded by the existing delivery ledger. |
| Moss maturation | 10 | 10, unchanged. Resident arrivals do not directly grant XP. |
| Quest turn-ins | Main quests 2–20; optional quests all 5 | Main quest rewards remain 2–20. Optional lessons pay 5, ore and factory milestones 8–10, complex trade and polar milestones 12, and major TBM milestones 12–20. The journal shows each reward before turn-in; receipts prevent duplicate XP. |

Failed or cancelled actions, previews, line edits, save loading and inventory transfers do not create direct action rewards. Automatic production contributes only through the ongoing factory reward below. Build rewards apply when a paid building is committed, not when an unfunded plan is drawn. Scanner discovery bonuses compare persisted ore and water discovery IDs inside the successful scan transaction, rather than counting repeated readings, unrelated scout discoveries or units. The same scan may discover many signals but earns only one bonus.

As a repeatable sanity check rather than a time estimate, five basic pickups, crafting a shovel, placing Terr-B, crafting wire and turning in four starter quests total 18 XP under this schedule: level 2 with 8/12 toward level 3. Actual pacing depends on what the player collects and claims. Higher rewards merit further playtesting on real saves; no elapsed-time claim is implied by this arithmetic.

## Ongoing colony rewards

Every 288 active simulation seconds (one sol), the colony reviews committed factory production and resident wellbeing. Factory batches in an industrial factory earn 1, 2 or 3 work units for tiers 1, 2 or 3. Every five work units earn 1 XP at the review, up to 3 XP per sol; unused fractions and excess work do not carry into the next sol. Existing production totals are not backfilled. Standalone processors, previews, blocked work and failed production transactions do not count.

A sol also earns 1 wellbeing XP if at least 80% of its seconds are healthy. A healthy second requires a nonempty, fully represented resident roster, no essential service shortage, and at least 80% of residents in enabled homes with food, water, energy and social needs each at 40 or above. No residents means no wellbeing XP. A healthy moment does not guarantee a reward: the colony menu projects the point only if the target remains reachable and current conditions continue.

The maximum is 4 XP per sol, approximately 50 XP per active simulation hour. Time advances with the game simulation, not while the game is closed. A factory counter commits with the paid production transaction; the colony saves its cursor, window and XP together. Save failures do not advance the reward cursor. Old or damaged reward windows start a new baseline without historical XP. If an older production snapshot is restored, its counter must exceed the saved high-water mark before factory XP resumes. These rates are initial balance targets and require longer playtests.
