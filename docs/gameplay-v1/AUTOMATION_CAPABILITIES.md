# Auto conveyor capabilities

Auto conveyors ask the registered structure capability what it can export and what the receiver currently requests. `outputs()` and `accepts(item)` describe possible products and compatible inputs for planning; `exportable(site, unit, item)` and `requested(site, unit, item)` describe the current transaction. A receiver returns the missing whole-item quantity, `0` for no current demand, or `Infinity` for unrestricted storage. The conveyor checks demand and the optional pure `availability(site, unit, state, direction)` gate again when an item arrives, so competing runs cannot overfill a job and a structure can block unsafe transfers using the current transaction state. Paused, unpowered and full routes remain blocked by the shared transport engine.

For processors, demand covers the current executable batch and at most one real next batch. Lookahead is admitted only when it leaves room for all current missing inputs; it never imports a whole long queue or an extra nonexistent finite batch. Paused future orders and disabled bays do not add demand. Dedicated internal inlets own their ingredients and cargo. Once a batch finishes, the window advances with the queue or repeat order. Producer export hooks must reserve required inputs. Existing manual filtered conveyors retain their separate explicit-cargo behavior.

Register an `AutomationCapability` instance on the structure's `MachineDefinition` and declare its item ports. For example:

```ts
import { AutomationCapability } from '@/models/machines/AutomationSDK';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import type { ProductionSite, ProductionUnit } from '@/models/machines/Production';

class FilterAutomation extends AutomationCapability {
  outputs() { return ['wire']; }
  accepts(item: string) { return item === 'iron'; }
  requested(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return item === 'iron' ? Math.max(0, 2 - (unit?.stock.iron ?? 0)) : 0;
  }
  exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) {
    return item === 'wire' ? (unit?.stock.wire ?? 0) : 0;
  }
}

MachineRegistry.register({
  blueprintId: 'example_filter', title: 'Filter', subtitle: 'Example', category: 'colony',
  ports: [{ id: 'items', label: 'Items', type: 'item', direction: 'bidirectional' }],
  widgets: [], automation: new FilterAutomation(),
});
```

`MachineRegistry.getAutomation(id)` exposes the registered contract; UI code can also use `automationCapability(id)` and `autoRequested(site, unit, item)` from `MachineAutomation`. Capability instances exist only in the runtime registry. Game saves continue to contain ordinary validated production data and do not serialize classes. Legacy shared buffers do not record the origin of individual items: if an idle processor has no output evidence, Auto holds ambiguous stock and the player can use an explicit filtered conveyor.

For common cases, `MachineAutomation` also exports reusable runtime strategies:

- `new StorageAutomation()` accepts and exports any stock and requests an unlimited quantity.
- `new FixedAutomation(outputs, inputs)` declares a fixed output catalog and a target input stock map, for example `new FixedAutomation(['soil'], { regolith: 1 })`.
- `new ProcessorAutomation(blueprintId)` uses registered recipes, processor queues and input reservations. Subclasses may override its protected `recipes()` selection and other capability hooks for specialized machines. Register the strategy on a definition with correctly directed item ports.

These are runtime strategies, not saved objects; changing registration never changes the plain-data save format.

## Demand purpose and waiting reasons

Receivers own optional pure `demandClass(site, unit, item, state)`, `priorityDemand(site, unit, item, state)` and `demandWait(site, unit)` hooks. At equal outlet priority the engine feeds `work`, then explicit `stock` deficits, then `overflow`. Explicit First/Normal/Last choices still apply before purpose, and peer outlets retain weighted service. The default capability is work; new registered classes need no routing or UI blueprint switch.

`StorageAutomation` accepts overflow only within its finite physical room (240 shared item slots for the ordinary depot), less stock and committed arrivals. Its stock targets raise only their unmet quantity into the stock tier; a target is a replenishment minimum, not a hard storage maximum. The source holds finite unmet higher-purpose demand while its path is busy, and can send surplus to overflow. Keep, local input reservations and promised goal freight still apply.

Wait readings use the actual allocator gates. Empty sources, no work, paused orders, other required cargo, incoming inputs, source reserves, full buffers and downstream outages have distinct causes. A zero request for one available item does not prove that a recipe has every ingredient. Runtime capability wait hooks must remain conservative about that distinction. A physical parcel retains its destination reservation through queue edits, temporary outages and reload; demand priorities do not reassign or destroy cargo already loaded.

Cargo alternatives and explicit-only inputs also belong to the capability. `preferredCargo(source)` returns an ordered list; other base inputs keep their normal arbitration. `retainsInput(item)` keeps a connected consumer's preferred feed available before unrestricted storage, and `explicitInput(item)` permits a deliberate filtered terminal on an Auto trunk without adding that item to Auto demand. Garden food preference and organic waste/reclaimer preferences implement these hooks; the routing engine does not identify their structure names. Freshness metadata continues to follow food across pickup, delivery, return and in-flight spoilage.

Weighted conveyor counters use saved numeric virtual clocks so a newly active outlet does not demand repayment for its entire idle history. Direct timers settle through the same fair-turn policy, retaining independent timer progress and parallel belt capacity.


## Conveyor deck sockets

`AutomationCapability.conveyorPorts(site)` supplies stable IDs, labels, directions and local offsets. The default `buffer` accepts either direction at (0, 0.29, 0) metres. The machine's item port directions and `canConnect` still apply. Override the method to supply multiple floors. Calculate any floor and upgrade adjustments in the capability. Offsets are final local metres and the adapter applies yaw once. Transit fittings use `conveyorTransit = true` and a zero offset because their coordinates already lie on the deck.

`ConveyorGeometry.ts` accepts local sites or an explicit `origin` with global site anchors. Pass the same local `ground(x, z)` sampler and factory `expanded(id)` callback to `quoteLine`, `conveyorAnchors` and `conveyorPath`. A missing result from a supplied ground sampler invalidates the survey. Omitting the sampler is for offscreen estimates only. Supply live terrain when paying for a line.

- Persist `fromPort` and `toPort` for new belts. All bend coordinates are relative to the selected source socket, including Y. Omit a bend's Y to follow soil. Explicit heights interpolate along ramps and around tangent bends. Atlas travel changes only X/Z.
- Quotes measure the 3D survey between anchors before corner setbacks and shell trimming. Store the accepted quote's `length` in `surveyLength` for offscreen travel. Recompute on edits. Belts without port IDs or bend heights retain horizontal pricing and follow terrain.
- Preview and hit testing use the final rounded `conveyorPath`. Pass that path to `ConstructionView.draw(path, color, true)`. Use `projectConveyor(path, hit)` with the picked Y for stacked routes. Its `along` distance and `conveyorLength(path)` measure the visible deck. A crossing alone creates no route connection.

## Shared conveyors

A junction is a deck socket with no inventory. Its saved global position projects through `conveyorSites(state, origin)`. Only explicit shared node IDs connect belts. Crossings at different heights remain independent.

- Use `useSitePlanStore().quoteConveyor(draft)` for the preview and `commitConveyor(draft)` for Build. A site endpoint is `{ site: id, port: portId }`. A free endpoint uses `{ point: globalDeckPosition }`. A tap adds `tap: expectedSpan` to the point, projected onto the sampled physical path first. To edit an existing span set `draft.expected` to its original snapshot. The store rechecks the survey and settings under the inventory lock. Live progress changes are allowed.
- A new fitting costs one Iron and one Wire. A tap apportions the original material credit between the two lengths. Use `paidSections ?? sections` for credit and the quote's integral `cost` for payment. The two display section counts can round up independently. A legacy horizontal bill can also carry `inheritedRise` metres of already installed slope. Moving a building records the verified length with the payment receipt, preserving cargo position as a fraction of its leg.
- When a path contains Auto, check the producer's exportable stock and the receiving class's current demand. Every manual span on the path filters the item. The largest Keep value applies at the real source. Entirely manual paths use the receiving class's manual hooks.
- Every shared pickup removes one item and reserves each remaining span and one destination slot. A parcel clears each span as it leaves. A stopped final branch holds its cargo there while the trunk serves other outlets. An edited recipe may need to be restored before that cargo can unload. Resume paused spans and make room before removing a route with assigned cargo.
- `spanDemand` computes outstanding compatible demand for the picker. `planConveyors` checks current power, stock, reservations, branch policy and eligibility. Its `available` map gives eligible items by span. `conveyorCargo(state, lineId)` returns only the item physically on the span. A shared span takes four powered seconds per eight surveyed metres at normal speed, with a minimum of one simulation tick per leg. Direct lines retain their existing timing.
