// Consumers supply a short list of visual options. Only stable option IDs go
// into a save. All material properties come from the local asset definition.
export type AssetSettings = Record<string, string>;
export interface Finish {
  color?: string;
  roughness?: number;
  metallic?: number;
  emission?: number;
}
export interface AssetChoice {
  id: string;
  label: string;
  swatch?: string;
  finish?: Finish;
}
export interface AssetField<Slot extends string = string> {
  id: string;
  label: string;
  slot: Slot;
  choices: readonly AssetChoice[];
}
export type AssetSpec<Slot extends string = string> = readonly AssetField<Slot>[];

export function validSettings(spec: AssetSpec, value: unknown) {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, id]) =>
    spec.find((field) => field.id === key)?.choices.some((choice) => choice.id === id)
  );
}

// Omit the first (authored) choice. A reset restores the original payload,
// so an untouched or restyled legacy floor doesn't need a save migration.
export function assetSettings(spec: AssetSpec, value?: AssetSettings): AssetSettings | undefined {
  if (!value) return;
  const result: AssetSettings = {};
  for (const field of spec) {
    const id = value[field.id];
    if (id !== field.choices[0].id && field.choices.some((choice) => choice.id === id))
      result[field.id] = id;
  }
  return Object.keys(result).length ? result : undefined;
}

export function assetFinishes<Slot extends string>(spec: AssetSpec<Slot>, value?: AssetSettings) {
  const finishes: Partial<Record<Slot, Finish>> = {};
  if (value)
    for (const field of spec) {
      const choice = field.choices.find((option) => option.id === value[field.id]);
      if (choice?.finish) finishes[field.slot] = { ...finishes[field.slot], ...choice.finish };
    }
  return finishes;
}
