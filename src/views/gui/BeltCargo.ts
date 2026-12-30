import { beltAccepts } from '@/models/building/SitePlan';
import { automationCapability } from '@/models/machines/MachineAutomation';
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
  selected?: string,
  demand?: (item: string) => number,
  unavailable?: string
): BeltCargoOption[] {
  const outputs = source ? automationCapability(source).outputs() : undefined;
  const candidates = [...new Set(productionItemIds())];
  const compatible = (item: string) => !destination || beltAccepts(destination, item);
  const autoCompatible = (item: string) =>
    !destination || automationCapability(destination).accepts(item);
  const suggested = outputs ?? candidates.filter(compatible);
  const ranked = [...suggested].sort(
    (left, right) =>
      Number(autoCompatible(right) && !!demand && demand(right) > 0) -
      Number(autoCompatible(left) && !!demand && demand(left) > 0)
  );
  const visible = outputs
    ? [...ranked, ...candidates.filter((item) => !outputs.includes(item) && compatible(item))]
    : ranked;
  const waiting =
    !!destination &&
    !!demand &&
    !suggested.some((item) => autoCompatible(item) && demand(item) > 0);
  // Keep a saved manual choice legible after changing either endpoint.
  if (selected && !visible.includes(selected)) visible.push(selected);
  return [
    {
      value: '__auto__',
      label: unavailable
        ? 'Auto · waiting'
        : waiting
          ? 'Auto · waiting for demand'
          : 'Auto · compatible cargo',
      icon: 'belt' as const,
    },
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
            : !autoCompatible(item)
              ? 'Manual only · destination cannot use automatically'
              : outputs
                ? unavailable
                  ? 'Source output · waiting'
                  : demand
                    ? demand(item) > 0
                      ? 'Source output · requested'
                      : 'Source output · waiting for demand'
                    : 'Source output'
                : undefined,
      };
    }),
  ];
}
