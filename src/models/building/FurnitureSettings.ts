import type { Furnishing, Item } from './InteriorLayout';
import {
  assetSettings,
  validSettings,
  type AssetChoice,
  type AssetField,
  type AssetSpec,
} from './AssetSettings';

type Slot = 'shell' | 'linen' | 'fabric' | 'frame' | 'cyan' | 'amber' | 'growLight' | 'reading';
function color<T extends Slot>(slot: T, label: string, id = 'color', original?: string): AssetField<T> {
  const authored = slot === 'fabric' ? '#e67c42' : slot === 'linen' ? '#468c94' : '#efe1bc';
  const choices: AssetChoice[] = [
    { id: 'original', label: 'Original', swatch: original ?? authored },
  ];
  for (const [id, name, hex] of [
    ['coral', 'Coral', '#e9635a'],
    ['gold', 'Saffron', '#ffc450'],
    ['jade', 'Jade', '#47c8a5'],
    ['blue', 'Ocean', '#4286d9'],
    ['iris', 'Iris', '#ac82de'],
    ['graphite', 'Graphite', '#464e5b'],
  ])
    choices.push({ id, label: name, swatch: hex, finish: { color: hex } });
  return { id, label, slot, choices };
}
function texture(slot: Slot): AssetField<Slot> {
  return {
    id: 'finish',
    slot,
    label: 'Finish',
    choices: [
      { id: 'original', label: 'Original' },
      { id: 'matte', label: 'Matte', finish: { roughness: 0.94, metallic: 0 } },
      { id: 'gloss', label: 'Gloss', finish: { roughness: 0.16, metallic: 0.26 } },
    ],
  };
}
function light(slot: Slot): AssetField<Slot> {
  return {
    id: 'light',
    slot,
    label: 'Light',
    choices: [
      { id: 'original', label: 'Original' },
      { id: 'off', label: 'Off', finish: { color: '#36495b', emission: 0 } },
      { id: 'warm', label: 'Warm', finish: { color: '#ff9848', emission: 1.2 } },
      { id: 'ice', label: 'Cool', finish: { color: '#62dbff', emission: 1.2 } },
    ],
  };
}
export const towerSpec = [
  color('shell', 'Cladding', 'color', '#ebe4d4'),
  color('frame', 'Frame', 'frame', '#3c4143'),
] satisfies AssetSpec<'shell' | 'frame'>;
const cushion = [color('fabric', 'Fabric'), texture('fabric')];
const cabinet = [color('shell', 'Color'), texture('shell')];
export const furnitureSpec: Record<Furnishing, AssetSpec<Slot>> = {
  lamp: [color('shell', 'Shade'), light('reading')],
  footstool: cushion,
  shelf: cabinet,
  screen: [color('shell', 'Case'), light('cyan')],
  sink: [color('shell', 'Case'), light('amber')],
  stove: [color('shell', 'Case'), light('amber')],
  sofa: cushion,
  seat: cushion,
  bunk: [color('linen', 'Blanket'), light('amber')],
  pot: cabinet,
  grow: [color('shell', 'Tray'), light('growLight')],
  bench: [color('shell', 'Surface'), light('cyan')],
  locker: [color('shell', 'Doors'), light('cyan')],
  table: [color('shell', 'Surface'), texture('shell')],
};
export function validFurnishingSettings(item: Item) {
  return validSettings(furnitureSpec[item.kind], item.settings);
}
export function cloneFurnishing({ kind, x, z, turn, settings }: Item): Item {
  const normalized = assetSettings(furnitureSpec[kind], settings);
  return { kind, x, z, turn, ...(normalized ? { settings: normalized } : {}) };
}
