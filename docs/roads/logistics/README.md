# Terr-D dispatch and roundabouts

[Watch six trucks share a junction](six-way.mp4) · [See the phone controls](phone.jpg) · [Draw or edit roads](../README.md)

## Give a truck a job

Open **N → Manage** and click the truck or its moving tag. **Fit route** frames the stops and the current leg. The dashed amber line connects the two stops. The solid blue line follows the truck’s remaining drive, including bridge bends and the circulating lane. A ring marks its docking point.

![A loaded Terr-D follows the right lane on a curved bridge](terr-d.jpg)

- **Manual** — Choose **Set route**, then tap the pickup and delivery or drag between them. Use **A** and **B** to change either stop. Check the cargo, available stock and free space, then choose **Save route**. This repeats, even without a production order. Use it to stockpile resources, move ore to an independent depot or supply a service station.
- **Autopilot** — Choose **Autopilot** to supply active production orders. Terr-D looks for missing ingredients at producers and their connected output storage. It can deliver straight to the consumer, or to a storage zone feeding it by conveyor. It checks the order again at the pickup dock. A loaded truck finishes its delivery even if the recipe changes.
- **Switching** — Enabling autopilot saves the previous manual route. **Resume manual route** restores it. If loaded, **Stop after delivery** schedules the switch and **Keep autopilot on** cancels it. Without a previous route the truck parks. Saving a new manual route replaces the old one. Wait until an empty truck exits the road to edit its stops.

Trucks carry up to four items per trip. Keep both stops within 80 m of the truck’s original placement and of each other. Allow two seconds at each dock. Build a powered Terr-H service depot for longer shifts.

## Try an extraction line

1. Power a Terr-C on accessible ground. Run a **Regolith** conveyor to storage A. Set **Keep at A** on this conveyor to 2 to retain two units at the excavator.
2. Place a second storage zone B near an industrial factory. Run a **Regolith** conveyor from B into the factory. Wire a generator to the factory, install an ore mill and order two batches of **Refine Iron**.
3. Select a Terr-D and enable **Autopilot**. With empty input buffers, the two orders require six regolith. With enough stock at A the truck takes four, then two. If production is slower, the truck can make more, smaller trips.
4. Open **Flow** and select the factory while the truck is loaded. **Trace** follows the feed belt back to the incoming truck. The mill makes two iron. Once the order is covered the truck waits for more work.

Autopilot uses one adjacent storage zone at each end. It leaves unconnected storage alone. Manual routes, loaded vehicles, output reserves and goods inside factory belts count when it checks what is available. Keep the right conveyor direction and cargo selected. A paused or unpowered conveyor can block the order. If an approach is obstructed, the truck tries another eligible job and retries the blocked one later. Loaded trucks retain their cargo if the destination fills.

## Build a junction

Draw a third road to an existing node or cross surface roads at the same elevation. To add more approaches, start on the paved apron. Leave at least **40°** between neighboring arms and room for an outer radius of **9–15 m**. The planner checks the enlarged circle against nearby buildings and adjoining bridge ramps. Leave about 7–18 m of open approach between the pavement end and each dock.

![Three-, four-, five- and six-arm circles at unequal angles](approaches.jpg)

Haulers drive on the right and yield to circulating traffic. A five- or six-arm roundabout can admit a second truck when their bearings are more than 12 m apart along the circulating lane. The second truck still has to clear the vehicles and road geometry in front of it.

## Reproduce the audit

The clip shows a leveled test site with six stocked depots. It uses the game’s saved truck routes, fixed simulation steps and a moving inspection camera. The separate extraction test starts without freight, operates the conveyors and production controls, and checks the terrain debits against the final stock.

| Check | Coverage |
| --- | --- |
| RoadJunctions | 128 directed entry/exit pairs across six layouts. Six simultaneous trucks, two loads each, three six-arm layouts in both orders. Clearance sampled every 50 ms. A separate automatic order reloads on the ring. |
| FreightDispatch and FreightPipeline | Recipe inputs, two-depot deliveries, reserves, competing trucks, blocked approaches, canceled orders, output space and stock conservation. |
| freight-roads and automation-access | Paid construction, snapping, bridge editing, opposite-direction runs, moving truck selection, touch and manual stop changes. |
| freight-dispatch | Powered extraction, connected depots, factory production, stop and resume, reload with cargo, Flow tracing and the full console. |

```sh
npx vitest run RoadJunctions FreightDispatch FreightPipeline ProductionStore AutomationFlow
npx playwright test freight-roads.spec.ts automation-access.spec.ts freight-dispatch.spec.ts automation-flow.spec.ts factory-line.spec.ts physical-logistics.spec.ts
```
