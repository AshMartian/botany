import { beltAccepts } from '@/models/building/SitePlan';
import { beltSourceOutputs } from '@/models/machines/BeltSource';
import { productionItemIds } from '@/models/machines/Production';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';

interface BeltCargoOption {
  value: string;
  label: string;
  icon?: 'belt';
  item?: string;
  disabled?: boolean;
  description?: string;
}

/** Show what the source can produce, including outputs the destination cannot use. */
export function beltCargoOptions(
  source?: string,
  destination?: string,
  selected?: string
): BeltCargoOption[] {
  const outputs = source ? beltSourceOutputs(source) : undefined;
  const candidates = [...new Set(productionItemIds())];
  const compatible = (item: string) => !destination || beltAccepts(destination, item);
  const visible = outputs
    ? [...outputs, ...candidates.filter((item) => !outputs.includes(item) && compatible(item))]
    : candidates.filter(compatible);
  // Keep a saved manual choice legible after changing either endpoint.
  if (selected && !visible.includes(selected)) visible.push(selected);
  return [
    { value: '__auto__', label: 'Auto · compatible cargo', icon: 'belt' as const },
    ...visible.map((item) => {
      const fromSource = !outputs || outputs.includes(item);
      const accepted = compatible(item);
      return {
        value: item,
        label: getItemDisplayName(item),
        item,
        disabled: !accepted,
        description: !accepted
          ? 'Not accepted by destination'
          : !fromSource
            ? 'Other stock · manual only'
            : outputs
              ? 'Source output'
              : undefined,
      };
    }),
  ];
}
