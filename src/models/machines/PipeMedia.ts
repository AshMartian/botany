export const gases = {
  oxygen: { name: 'Oxygen', symbol: 'O₂', color: '#99ebff' },
  hydrogen: { name: 'Hydrogen', symbol: 'H₂', color: '#d2a0ff' },
  methane: { name: 'Methane', symbol: 'CH₄', color: '#82f3b1' },
};
export type Gas = keyof typeof gases;
export function isGas(item: string): item is Gas {
  return Object.hasOwn(gases, item);
}
export function gasPipe(l: { kind: string; item: string }): l is { kind: 'pipe'; item: Gas } {
  return l.kind === 'pipe' && isGas(l.item);
}
export const gasPorts = [
  'storage_depot_01',
  'replicator_01',
  'industrial_factory_01',
  'pipe_joint_01',
  'moxie_01',
  'sabatier_01',
];

/** Water is also the default medium of older pipe saves. */
export function waterInlet<T extends { kind: string; item: string; to: string }>(
  lines: readonly T[] | undefined,
  destination: string
) {
  return lines?.find((line) => line.kind === 'pipe' && line.to === destination && !gasPipe(line));
}
