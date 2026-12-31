# Conveyor routes

## Build another run

In the 3D construction view, choose **Conveyor** from Site tools. Drag from the supplier to the destination or tap A and B in order. Choose **Connect** to pay for the quoted route. **Plan conveyor** queues a site-to-site run for delivery. The optional **Track** action opens its supply progress.

The tool stays open after either action. For another outlet, tap a new destination and connect. Drag a different pair of pins to swap suppliers in one gesture, or clear A with its ×. A new junction at B becomes the next source. Check A before continuing.

**Connections → Conveyor out** starts in Auto. Auto routes available outputs to downstream demand. Storage can supply requested stock. For example, a refinery making Silicon can supply a Replicator queued for Silicon Wafers while keeping its Regolith and Water. Selecting an individual cargo filters the run. Open the rate control for Keep at A and speed. Cargo, Keep and rate changes on an installed conveyor take effect immediately.

**Max** shows how quickly a single span can clear at full power. Shared belts take at least one simulation tick per span and finish on a whole tick. A 5 m span at standard speed takes three ticks, so its limit is 20 items per minute. Longer paths, competing loads, lower power or blocked receivers can reduce deliveries. Split controls use the current drive for each span’s limit.

## Recover a stranded item

A paused belt, a full buffer or a changed order holds the item on its route. Resume the belt, free space or restore demand. Incoming rover loads and conveyor items reserve room in the receiving buffer.

If a receiver closes permanently, such as a lost Living Spore Dome, select the **final belt into that receiver** in Manage. Choose **Return 1** to send the named item to the original source. Free a slot there first if needed. **Back** leaves the item in place. After the return, remove the connection to dismantle the receiver. The junction never stores the item.

## Join or cross

- Drop an **endpoint** on the deck to see **Join belt**. Connect adds a real junction and the new span in one payment. Select the junction in Manage to inspect its connections or add a supply or outlet.
- Drop an endpoint on clear ground for a new junction. Each new junction adds one Iron and one Wire to the bill. The existing run keeps its paid credit across a split. Routes involving a junction use Connect.
- Place a point beside a belt for parallel alignment at 1.4 m between centers. Hold Alt to bypass snapping. A crossing alone cannot exchange cargo. Leave at least 1.25 m of vertical clearance when crossing over another run.
- Machines with multiple suitable ports show a floor selector beside the endpoint. Other machines use their available port automatically.

## Adjust the shape

Select an installed belt in Manage, or double-click it with the conveyor tool. Choose **Edit route** before changing its shape. Tap open ground to add a bend, drag to move it and select its numbered handle to adjust height. The displayed height is relative to the source port. Use the 0.5 m buttons, Page Up and Page Down, or Alt-drag the handle vertically. **Ground** restores terrain following. **Remove** deletes the selected bend.

Allow up to eight bends, at least 0.5 m between points, a maximum rise of 0.65 m per horizontal metre and up to 48 m of surveyed route. Each 8 m section or part of a section costs one Iron and one Wire. The quote accounts for 3D length and credit already paid. **Save changes** applies the edited shape. **Cancel** discards draft geometry while keeping any immediate settings already saved. Site Plan can draw new runs and opens installed conveyors in the locked 3D editor.

## Implementation and checks

The editor keeps tentative points and the original selected span in memory. Only the store's validated transaction allocates permanent IDs, pays for fittings and updates the network. It checks the selected span again on commit. A stale edit needs a fresh selection. Plan checks the quoted deck, length and cost under the inventory lock before scheduling work or moving materials. Unfinished ports can still be planned together.

New parcels get a persistent ID at pickup. The return command checks the complete current load, including its path, leg and progress. Older saves without IDs retain their cargo. An automation class reports irreversible inlet loss through `permanentClosure`. Temporary availability changes keep the parcel in transit.

Saved bends use source-port-relative x and z, plus an optional relative y. Omitting y preserves a ground-following bend. Junctions use global deck positions.

See `src/tests/features/ConveyorSnap.spec.ts` for snap and directional port cases and `tests/e2e/conveyor-network.spec.ts` for paid touch and mouse construction, correction, actual delivery and persistence.
