import type { ProductionSite, ProductionState, ProductionUnit } from './Production';

/** Offset is in final local metres, including any floor or upgrade transform.
 * The route adapter applies the site's yaw and translation exactly once. */
export interface AutomationConveyorPort {
  id: string;
  label: string;
  direction: 'in' | 'out' | 'bidirectional';
  offset: { x: number; y: number; z: number };
}
export const bufferPort: AutomationConveyorPort = {
  id: 'buffer',
  label: 'Buffer',
  direction: 'bidirectional',
  offset: { x: 0, y: 0.29, z: 0 },
};

/** Runtime-only contract: saved units remain plain data. Infinity means an
 * unrestricted buffer; zero means no current automatic demand. */
export type AutomationDemandClass = 'work' | 'stock' | 'overflow';

export abstract class AutomationCapability {
  /** Scheduling purpose is owned by the receiver, independently of its blueprint. */
  demandClass(
    _site: ProductionSite,
    _unit: ProductionUnit | undefined,
    _item: string,
    _state: Readonly<ProductionState>
  ): AutomationDemandClass {
    return 'work';
  }
  /** Ordered alternatives; unlisted base inputs keep their normal arbitration. */
  preferredCargo(_source: boolean): readonly string[] {
    return [];
  }
  /** Keep this input available for a connected consumer before unrestricted storage. */
  retainsInput(_item: string): boolean {
    return false;
  }
  /** Deliberate terminal filters can opt into inputs excluded from Auto. */
  explicitInput(_item: string): boolean {
    return false;
  }
  abstract outputs(): readonly string[] | undefined;
  abstract accepts(item: string): boolean;
  abstract requested(
    site: ProductionSite,
    unit: ProductionUnit | undefined,
    item: string,
    atTarget?: (id: string) => boolean
  ): number;
  abstract exportable(site: ProductionSite, unit: ProductionUnit | undefined, item: string): number;
  /** Only immutable source catalogs can prove a new route impossible. */
  readonly fixedOutputs: boolean = false;
  priorityDemand(
    _site: ProductionSite,
    _unit: ProductionUnit | undefined,
    _item: string,
    _state: Readonly<ProductionState>
  ): number {
    return Infinity;
  }
  demandWait(
    _site: ProductionSite,
    _unit: ProductionUnit | undefined
  ): 'No work queued' | 'Inputs supplied' | 'Orders paused' | 'No demand for this stock' {
    return 'No demand for this stock';
  }
  /** A changed work queue may finish a compatible, already-loaded delivery
   * into its reserved buffer slot. This never authorizes a new pickup. */
  acceptsCommittedInput(
    _site: ProductionSite,
    _unit: ProductionUnit | undefined,
    _item: string
  ): boolean {
    return false;
  }
  /** Manual lines retain explicit-cargo behavior independent of Auto demand. */
  manualAccepts(_item: string): boolean {
    return true;
  }
  /** Transit fittings occupy a deck socket and have no manufacturing shell. */
  readonly conveyorTransit: boolean = false;
  conveyorPorts(_site: ProductionSite): readonly AutomationConveyorPort[] {
    return [bufferPort];
  }
  canConnect(_source: boolean): boolean {
    return true;
  }
  /** Count same-item commitments for new loads only. Physical arrivals use tank room directly. */
  manualAllows(
    _site: ProductionSite,
    _unit: ProductionUnit | undefined,
    _item: string,
    _incoming = 0
  ): boolean {
    return true;
  }
  /** Only irreversible inlet loss permits returning a load. Temporary gates
   * (power, queue, pause or full stock) keep their physical reservation. */
  permanentClosure(_site: ProductionSite, _state: Readonly<ProductionState>): string | undefined {
    return;
  }
  /** Pure live-state gate, evaluated against the current transaction draft. */
  availability(
    site: ProductionSite,
    _unit: ProductionUnit | undefined,
    state: Readonly<ProductionState>,
    direction: 'source' | 'destination'
  ): string | undefined {
    return direction === 'destination' ? this.permanentClosure(site, state) : undefined;
  }
  reason(
    _site: ProductionSite,
    _unit: ProductionUnit | undefined,
    _atTarget?: (id: string) => boolean
  ): string | undefined {
    return;
  }
  ambiguous(_unit: ProductionUnit | undefined, _item: string): boolean {
    return false;
  }
}

export class AutomationCapabilityRegistry {
  private capabilities = new Map<string, AutomationCapability>();
  private definitions = new Map<string, AutomationCapability>();
  /** Independently registered defaults survive definition replacement. */
  register(blueprintId: string, capability: AutomationCapability): void {
    this.capabilities.set(blueprintId, capability);
  }
  registerDefinition(blueprintId: string, capability?: AutomationCapability): void {
    if (capability) this.definitions.set(blueprintId, capability);
    else this.definitions.delete(blueprintId);
  }
  get(blueprintId: string): AutomationCapability | undefined {
    return this.definitions.get(blueprintId) ?? this.capabilities.get(blueprintId);
  }
  unregister(blueprintId: string): boolean {
    return this.capabilities.delete(blueprintId);
  }
}
export const AutomationRegistry = new AutomationCapabilityRegistry();
