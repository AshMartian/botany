interface CargoStatus {
  status?: string;
  service?: { phase: string };
}

/** Narration follows committed simulation feedback; it never infers driving from cargo alone. */
export function cargoNarration(unit: CargoStatus): string {
  if (unit.status?.trim()) return unit.status;
  if (unit.service?.phase === 'charging') return 'Cargo held · charging at Terr-H';
  if (unit.service?.phase === 'to-pad') return 'Cargo held · returning to Terr-H';
  return 'Cargo held · transport order retained';
}
