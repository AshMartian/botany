import type { CargoPort } from './HaulJob';
export const TRADE_SECONDS = 60;
export const TRADE_OFFERS = [
  {
    id: 'silicon',
    name: 'Export 3 Iron → Import 2 Silicon',
    inputs: { iron: 3 },
    outputs: { silicon: 2 },
  },
  {
    id: 'iron',
    name: 'Export 4 Silicon → Import 2 Iron',
    inputs: { silicon: 4 },
    outputs: { iron: 2 },
  },
  {
    id: 'water',
    name: 'Export 3 Wire → Import 1 Water',
    inputs: { wire: 3 },
    outputs: { water: 1 },
  },
  {
    id: 'regolith',
    name: 'Export 2 Iron → Import 4 Regolith',
    inputs: { iron: 2 },
    outputs: { regolith: 4 },
  },
] as const;
export interface Shipment {
  padId: string;
  item: string;
  quantity: number;
}
export const SHIPMENT_LIMIT = 24;
export interface TradeOrder {
  shipment?: Shipment;
  offerId: string;
  sourceId: string;
  destinationId: string;
  enabled: boolean;
  repeat: boolean;
  phase: 'waiting' | 'flying' | 'landed' | 'complete';
  elapsed: number;
  completed: number;
  escrow?: { kind: 'export' | 'import'; stock: Record<string, number> };
  status: string;
}
export type TradePort = Pick<CargoPort, 'id' | 'stock' | 'capacity'>;
export function tradeOffer(id: string, shipment?: Shipment) {
  if (shipment !== undefined) {
    if (
      id !== 'shipment' ||
      !shipment ||
      typeof shipment.padId !== 'string' ||
      !shipment.padId ||
      typeof shipment.item !== 'string' ||
      !shipment.item ||
      !Number.isInteger(shipment.quantity) ||
      shipment.quantity < 1 ||
      shipment.quantity > SHIPMENT_LIMIT
    )
      return;
    const stock = { [shipment.item]: shipment.quantity };
    return { id, name: 'Inter-base shipment', inputs: stock, outputs: stock };
  }
  return TRADE_OFFERS.find((o) => o.id === id);
}
export function newTrade(
  offerId: string,
  sourceId: string,
  destinationId: string,
  repeat: boolean,
  shipment?: Shipment
): TradeOrder {
  if (!tradeOffer(offerId, shipment)) throw new Error('Unknown trade offer.');
  return {
    offerId,
    ...(shipment ? { shipment: { ...shipment } } : {}),
    sourceId,
    destinationId,
    repeat,
    enabled: true,
    phase: 'waiting',
    elapsed: 0,
    completed: 0,
    status: 'Waiting for funded exports',
  };
}
export function advanceTrade(
  order: TradeOrder,
  source: TradePort | undefined,
  destination: TradePort | undefined,
  power: number,
  flightSeconds = TRADE_SECONDS
): void {
  const offer = tradeOffer(order.offerId, order.shipment);
  if (!offer) {
    order.status = 'Offer unavailable · cargo retained';
    return;
  }
  if (order.phase === 'complete') return;
  if (!order.enabled || power <= 0) {
    order.status = 'Paused · exports and imports retained';
    return;
  }
  if (order.phase === 'flying') {
    // Use a fixed progress scale across equipment changes and save versions.
    order.elapsed += (Math.max(0, Math.min(1, power)) * TRADE_SECONDS) / flightSeconds;
    order.status = order.shipment
      ? 'In flight · bound for receiving pad'
      : 'Powered flight · exports paid';
    if (order.elapsed + 1e-8 < TRADE_SECONDS) return;
    order.escrow = { kind: 'import', stock: { ...offer.outputs } };
    order.phase = 'landed';
    order.elapsed = TRADE_SECONDS;
  }
  if (order.phase === 'landed') {
    const stock = order.escrow?.stock;
    if (!stock) {
      order.status = 'Manifest needs recovery';
      return;
    }
    const quantity = Object.values(stock).reduce((n, q) => n + q, 0);
    if (
      !destination ||
      Object.values(destination.stock).reduce((n, q) => n + q, 0) + quantity > destination.capacity
    ) {
      order.status = order.shipment
        ? 'Cargo held · make space in receiving depot'
        : 'Imports held · destination unavailable or full';
      return;
    }
    for (const [id, q] of Object.entries(stock))
      destination.stock[id] = (destination.stock[id] ?? 0) + q;
    delete order.escrow;
    order.completed++;
    order.elapsed = 0;
    order.phase = order.repeat ? 'waiting' : 'complete';
    if (!order.repeat) order.enabled = false;
    order.status = order.shipment
      ? 'Shipment delivered'
      : 'Imports delivered · next flight needs fresh exports';
    return;
  }
  if (!source || Object.entries(offer.inputs).some(([id, q]) => (source.stock[id] ?? 0) < q)) {
    order.status = 'Waiting for funded exports in source Storage Zone';
    return;
  }
  for (const [id, q] of Object.entries(offer.inputs)) source.stock[id] -= q;
  order.escrow = { kind: 'export', stock: { ...offer.inputs } };
  order.phase = 'flying';
  order.elapsed = 0;
  order.status = 'Exports reserved · launching';
}
export function validTrade(value: unknown): value is TradeOrder {
  const o = value as TradeOrder;
  const offer = o && tradeOffer(o.offerId, o.shipment);
  if (
    !offer ||
    typeof o.sourceId !== 'string' ||
    typeof o.destinationId !== 'string' ||
    typeof o.enabled !== 'boolean' ||
    typeof o.repeat !== 'boolean' ||
    !['waiting', 'flying', 'landed', 'complete'].includes(o.phase) ||
    !Number.isFinite(o.elapsed) ||
    o.elapsed < 0 ||
    o.elapsed > TRADE_SECONDS ||
    !Number.isInteger(o.completed) ||
    o.completed < 0 ||
    typeof o.status !== 'string'
  )
    return false;
  if (
    o.escrow &&
    (!['export', 'import'].includes(o.escrow.kind) ||
      !o.escrow.stock ||
      Object.values(o.escrow.stock).some((q) => !Number.isInteger(q) || q < 1))
  )
    return false;
  if (o.escrow) {
    const { stock, kind } = o.escrow;
    const expected = kind === 'export' ? offer.inputs : offer.outputs;
    if (
      Object.keys(o.escrow.stock).length !== Object.keys(expected).length ||
      Object.entries(expected).some(([id, q]) => stock[id] !== q) ||
      o.escrow.kind !== (o.phase === 'flying' ? 'export' : 'import')
    )
      return false;
  }
  return (o.phase === 'flying' || o.phase === 'landed') === !!o.escrow;
}
