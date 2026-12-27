// Each key is a mirrored fabrication and picking region. A single scalar per
// setting keeps undo, old colony snapshots and browser favorites independent.
export const parts = {
  head: 'Head',
  chest: 'Chest',
  back: 'Back',
  waist: 'Waist',
  pelvis: 'Hips',
  shoulder: 'Shoulders',
  arm: 'Upper arms',
  forearm: 'Forearms',
  hand: 'Hands',
  thigh: 'Thighs',
  shin: 'Shins',
  foot: 'Boots',
} as const;
export type Part = keyof typeof parts;
export const partKeys = Object.keys(parts) as Part[];
export const fittings = ['None', 'Tube', 'Spike', 'Lamp', 'Pipe', 'Rail', 'Vent', 'Armor'] as const;
export type Fitting = (typeof fittings)[number];
export const partColor = (p: Part) => `${p}Color` as const;
export const mount = (p: Part) => `${p}Mount` as const;
export const scaleKey = (p: Part) => `${p}Scale` as const;

function localFields<K extends string, V>(key: (p: Part) => K, fallback: V) {
  return Object.fromEntries(partKeys.map((p) => [key(p), fallback])) as Record<K, V>;
}

export function localDefaults() {
  return {
    ...localFields(partColor, ''),
    ...localFields(mount, 'None'),
    ...localFields(scaleKey, 100),
  };
}

// Measured relative to the unscaled joint envelopes. A slider changes one
// continuous geometric property, independently of the selected profile.
export const contours = {
  polish: ['Polish', 25, 150],
  metal: ['Metallic paint', 0, 100],
  brightness: ['Signal power', 40, 160],
  crown: ['Crown height', 76, 116],
  jaw: ['Jaw width', 60, 120],
  neck: ['Neck length', 70, 130],
  taper: ['Chest taper', 55, 140],
  breast: ['Chest projection', 60, 145],
  waistWidth: ['Waist width', 62, 132],
  backDepth: ['Back depth', 65, 148],
  span: ['Socket spacing', 80, 125],
  capRoll: ['Cap rotation', 55, 145],
  elbow: ['Elbow hub', 78, 115],
  knee: ['Knee hub', 78, 115],
  shoulderWidth: ['Cap coverage', 68, 132],
  cuff: ['Cuff width', 60, 142],
  calf: ['Calf width', 65, 142],
  ankle: ['Ankle width', 65, 128],
  thighTaper: ['Thigh taper', 62, 132],
  toe: ['Toe height', 72, 140],
  plating: ['Armor thickness', 55, 150],
  bevel: ['Edge rounding', 45, 165],
} as const;
export type Contour = keyof typeof contours;
export const contourKeys = Object.keys(contours) as Contour[];
export const contourDefaults = Object.fromEntries(
  contourKeys.map((c) => [c, c === 'metal' ? 18 : 100])
) as Record<Contour, number>;

export const shapeChoices = {
  aerial: ['Flush', 'Single', 'Dual', 'Fin'],
  helmet: ['Crown', 'Dome', 'Cowl', 'Cutaway'],
  torso: ['Collar', 'Cuirass', 'Keel', 'Arc'],
  spine: ['Bands', 'Bellows', 'Lamella', 'Corset'],
  basin: ['Ring', 'Yoke', 'Cradle', 'Skirt'],
  dorsal: ['Cell', 'Cooler', 'Fairing', 'Vertebrae', 'Intake'],
  sleeve: ['Barrel', 'Struts', 'Shell', 'Box'],
  gauntlet: ['Sleeve', 'Gauntlet', 'Blade', 'Fluted'],
  quad: ['Band', 'Guard', 'Streamline', 'Block'],
  greave: ['Collar', 'Sabaton', 'Taper', 'Bulwark'],
  shoe: ['Pad', 'Tread', 'Split', 'Cleat', 'Saber'],
  fingers: ['Standard', 'Knuckle', 'Servo'],
} as const;
export type ShapeKey = keyof typeof shapeChoices;
export const shapeKeys = Object.keys(shapeChoices) as ShapeKey[];
export const shapeDefaults = Object.fromEntries(
  shapeKeys.map((k) => [k, shapeChoices[k][0]])
) as Record<ShapeKey, string>;
export const shellDefaults = () => ({ ...shapeDefaults, ...contourDefaults, ...localDefaults() });
export type ShellSettings = ReturnType<typeof shellDefaults>;

export function fitShell(out: ShellSettings, source: Partial<ShellSettings>, strict = false) {
  const invalid = (key: string) => {
    if (strict) throw Error('Invalid Terr-A setting ' + key);
  };
  function size(key: Contour | ReturnType<typeof scaleKey>, min: number, max: number) {
    const value = source[key];
    if (value === undefined) return;
    if (typeof value !== 'number' || !Number.isFinite(value)) return invalid(key);
    out[key] = Math.max(min, Math.min(max, value));
  }
  for (const key of contourKeys) size(key, contours[key][1], contours[key][2]);
  for (const key of shapeKeys) {
    const value = source[key];
    if (value === undefined) continue;
    const options: readonly string[] = shapeChoices[key];
    if (options.includes(value)) out[key] = value;
    else invalid(key);
  }
  for (const p of partKeys) {
    const k = partColor(p),
      m = mount(p),
      hex = source[k],
      detail = source[m];
    if (hex !== undefined) {
      if (typeof hex === 'string' && (!hex || /^#[0-9a-f]{6}$/i.test(hex))) out[k] = hex;
      else invalid(k);
    }
    if (detail !== undefined) {
      if (fittings.some((v) => v === detail)) out[m] = detail;
      else invalid(m);
    }
    size(scaleKey(p), 65, 135);
  }
}
