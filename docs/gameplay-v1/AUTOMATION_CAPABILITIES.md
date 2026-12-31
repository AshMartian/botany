# Auto conveyor capabilities

Auto conveyors ask the registered structure capability what it can export and what the receiver currently requests. `outputs()` and `accepts(item)` describe possible products and compatible inputs for planning; `exportable(site, unit, item)` and `requested(site, unit, item)` describe the current transaction. A receiver returns the missing whole-item quantity, `0` for no current demand, or `Infinity` for unrestricted storage. The conveyor checks demand and the optional pure `availability(site, unit, state, direction)` gate again when an item arrives, so competing runs cannot overfill a job and a structure can block unsafe transfers using the current transaction state. Paused, unpowered and full routes remain blocked by the shared transport engine.

For processors, demand is limited to the next executable batch before later queued work. Once that batch finishes, demand changes to the next batch or repeat order. This prevents a long queue from filling the buffer with ingredients needed later while the current batch waits. Producer export hooks must reserve required inputs. Existing manual filtered conveyors retain their separate explicit-cargo behavior.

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

## Conveyor deck sockets

`AutomationCapability.conveyorPorts(site)` supplies stable IDs, labels, directions and local offsets. The default `buffer` accepts either direction at (0, 0.29, 0) metres. The machine's item port directions and `canConnect` still apply. Override the method to supply multiple floors. Calculate any floor and upgrade adjustments in the capability. Offsets are final local metres and the adapter applies yaw once. Transit fittings use `conveyorTransit = true` and a zero offset because their coordinates already lie on the deck.

`ConveyorGeometry.ts` accepts local sites or an explicit `origin` with global site anchors. Pass the same local `ground(x, z)` sampler and factory `expanded(id)` callback to `quoteLine`, `conveyorAnchors` and `conveyorPath`. A missing result from a supplied ground sampler invalidates the survey. Omitting the sampler is for offscreen estimates only. Supply live terrain when paying for a line.

- Persist `fromPort` and `toPort` for new belts. All bend coordinates are relative to the selected source socket, including Y. Omit a bend's Y to follow soil. Explicit heights interpolate along ramps and around tangent bends. Atlas travel changes only X/Z.
- Quotes measure the 3D survey between anchors before corner setbacks and shell trimming. Store the accepted quote's `length` in `surveyLength` for offscreen travel. Recompute on edits. Belts without port IDs or bend heights retain horizontal pricing and follow terrain.
- Preview and hit testing use the final rounded `conveyorPath`. Pass that path to `ConstructionView.draw(path, color, true)`. Use `projectConveyor(path, hit)` with the picked Y for stacked routes. Its `along` distance and `conveyorLength(path)` measure the visible deck. A crossing alone creates no route connection.
