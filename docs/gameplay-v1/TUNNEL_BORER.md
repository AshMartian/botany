# TBM-1 tunnel borer

The TBM-1 is a recoverable tracked machine. Terr-C supplies the power, holds the launch point and keeps its previous surface order. The borer cuts into the same saved terrain as the shovel and backhoe.

## Build the workshop

Open **TBM-1 quests** in the ore survey or expand **TBM-1** at Terr-C. The journal suggests the next unfinished job. Each of the eight optional quests pays 5 XP on turn-in. A project completed ahead of the journal still counts.

| Colony level | Job | What to do |
| --- | --- | --- |
| 5 | Wire the workshop | Connect a generator by wire to a machine-bay Industrial Factory. |
| 5 | Forge the cutter head | Run eight Cutter Disc batches in a component press. |
| 6 | Build the tracked drive | Make two Crawler Drives in an assembly cell. |
| 7 | Calibrate underground navigation | Build one Guidance Array in an assembly cell. |
| 8 | Assemble the TBM-1 | Combine the components with 6 Iron and 2 Maintenance Kits. Collect the Tunnel Borer Kit into your pack. |
| 8 | Cut the entrance | Install the kit at a powered Terr-C. Make three manual cuts to unlock guidance for this rig. |
| 8 | Guide the TBM-1 to ore | Complete a guided cut and recover ore with this machine. |
| 8 | Ship the first load | Use Terr-D to unload ore from the borer at a Storage Zone. |

You can make parts in stages using the shared factory buffer. If starting from scratch at level 8, choose **Build a production line → TBM-1** on an empty floor. **Install & queue** spends 15 Iron, 11 Wire and 3 Silicon Wafers on a reusable press, three assembly cells and three belts. It queues one kit. Allow 79.5 kW for the line at peak, plus other colony loads.

Feed 50 Iron, 8 Silicon, 8 Water, 6 Power Cores, 10 Wire, 6 Silicon Wafers and 2 Maintenance Kits into shared stock. Starting from raw deposits, one kit takes 172 Iron Ore, 40 Silica Ore and 8 Water Ice across 150 batches. At 20 powered seconds per batch that is 50 machine-minutes. Concurrent machines can shorten elapsed time. These figures exclude the colony, vehicles and reusable line. When using belts, a connected inlet waits for its belt. Use an unconnected assembly cell for parts already sitting in shared stock.

## Drive a heading

Survey with the Portable Scanner first. At Terr-C choose a vein or enter a bearing toward a hillside. Leave a clear approach to the entrance 6 m from the dock. Install the kit and select **Drive TBM-1**.

| Control | Action |
| --- | --- |
| R / F | Raise or lower the head. Tap for a degree or hold to adjust. |
| A / D | Steer left or right. |
| W | Drive into the face. Positive pitch climbs and negative pitch descends. |
| S | Back along the recorded floor without excavating again. |
| Space | Stop or take manual control. |
| T | Toggle guidance to the saved survey target. |
| V | Check the truck in the rear camera. |
| Esc | Leave the cab. An engaged guidance order stays active. |

The on-screen controls also accept touch. Height is relative to the portal. A powered stroke advances 1.5 m, so a 30° descent lowers the tracks by 0.75 m. The head is limited to ±30°. Each subsequent stroke can change yaw by 14° and pitch by 10°. Gradual turns leave room for the truck. The cable allows 96 m of path. The drill stops before the existing 24 m dig limit, protected foundations, a turn into its own heading or an unsupported climb.

## Keep ore moving

Select a parked Terr-D and a Storage Zone at Terr-C and choose **Follow TBM-1**. Keep all surface legs within 80 m, the approach clear and a powered service pad reachable. One hauler follows each borer. It approaches the face on the steel deck, loads up to four units, backs to the portal and drives to storage. The machine holds twelve units. Guidance waits when full and stops at exhaustion or when a target needs realignment. Select **Set target** before starting guidance toward a different vein.

To move the rig, stop guidance and release or recall the truck. Wait for it to clear the tunnel. Reverse to the entrance, collect any remaining ore and recover the kit. The deck retracts and Terr-C resumes its previous order. The rock stays excavated and mined reserves stay spent.

Cutting requires streamed ground on the main Mars map. Guidance retains its order while waiting for missing terrain. Driving at the polar charts and simulating new cuts across unloaded terrain are outside this implementation.

## Verification

- `src/tests/features/BorerCrafting.spec.ts` runs the raw-material chain, level gates, installation costs, power loss, inter-bay delivery, persistence and kit collection.
- `BorerWorkshopUI.spec.ts` covers journal shortcuts, available ingredients, partial orders and the locked dock. `Borer.spec.ts`, `BorerCab.spec.ts` and `BoreFreight.spec.ts` cover geometry, input, camera, power, reserves, route validation, recall, cargo custody and reloading.
- `tests/e2e/tunnel-borer.spec.ts` stages a surveyed hill, fleet, wired factory and refined inputs. It uses the journal, unlocks the level-eight line, runs production at accelerated time, drives by keyboard and reloads with a truck below ground. Set `BORER_SHIFT=1` to extend through depletion, recharging and kit recovery. Set `BORER_QUALITY=high BORER_FRAMES=1` for render and motion review. Captures stay in Playwright output.
