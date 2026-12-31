import { contourDefaults, contours, fitShell, shellDefaults } from './BodyParts';
export const dimensions = {
  width: 'Chest width',
  depth: 'Chest depth',
  head: 'Head size',
  arms: 'Arm plating',
  legs: 'Leg plating',
  hips: 'Drive width',
  boots: 'Footprint',
};
export const weathering = { dust: 'Mars dust', wear: 'Edge wear' };
export const paints = { Ochre: '#f1a33b', Glacier: '#53ceec', Pearl: '#e4e2ce', Ember: '#ec6245' };
export const channels = {
  paint: 'Hull',
  trim: 'Ceramic',
  frame: 'Frame',
  light: 'Signal',
  titanium: 'Metal',
  glass: 'Glass',
};
export const colors = {
  paint: '#db612e',
  trim: '#e4ecef',
  frame: '#19273b',
  light: '#64eeff',
  titanium: '#8094a9',
  glass: '#0c1929',
};
export function factoryBody() {
  return {
    ...colors,
    ...shellDefaults(),
    width: 100,
    depth: 100,
    head: 100,
    arms: 100,
    legs: 100,
    hips: 100,
    boots: 100,
    dust: 0,
    wear: 0,
    shoulders: 'Round',
    visor: 'Classic',
    core: 'Standard',
    finish: 'Satin',
    optics: 'Strip',
    left: 'Bare',
    right: 'Bare',
    pack: 'Cell',
  };
}
export function equipment(level: number, dug: boolean, green: boolean, landed: boolean) {
  const arms = {
    Bare: '',
    Clamp: '',
    Scanner: level >= 2 ? '' : 'Level 2',
    Auger: dug ? '' : 'Excavate a basement',
  };
  return {
    shoulders: {
      Round: '',
      Guard: '',
      Petal: '',
      Mantle: '',
      Sweep: level >= 2 ? '' : 'Level 2',
      Bastion: dug ? '' : 'Excavate a basement',
    },
    visor: {
      Classic: '',
      Screen: '',
      Goggles: '',
      Horizon: '',
      Eclipse: level >= 3 ? '' : 'Level 3',
    },
    core: {
      Standard: '',
      Seismic: dug ? '' : 'Excavate a basement',
      Nursery: green ? '' : 'Prime a seeder bed',
      Orbital: landed ? '' : 'Unload Earth cargo',
    },
    optics: {
      Strip: '',
      Joy: '',
      Focus: '',
      Lenses: '',
      Twin: '',
      Orbit: '',
      Pixels: '',
      Beacon: level >= 3 ? '' : 'Level 3',
    },
    finish: {
      Satin: '',
      Carbon: '',
      Hazard: '',
      Lichen: green ? '' : 'Prime a seeder bed',
      Chevron: level >= 4 ? '' : 'Level 4',
      Honeycomb: level >= 5 ? '' : 'Level 5',
    },
    left: arms,
    right: arms,
    pack: {
      Cell: '',
      Relay: level >= 2 ? '' : 'Level 2',
      Jets: landed ? '' : 'Unload Earth cargo',
    },
  };
}

export type Frame = ReturnType<typeof factoryBody>;
type Equipment = ReturnType<typeof equipment>;

// The suit's chest emitter casts the local light. Use the same regional
// override and power bounds as the rendered shell, including unsaved previews.
export function signalLamp(data: Partial<Frame>) {
  const [, min, max] = contours.brightness;
  const value = data.brightness ?? contourDefaults.brightness;
  const power = Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : contourDefaults.brightness;
  const hex = [data.chest_light, data.light].find((c) => c && /^#[0-9a-f]{6}$/i.test(c));
  return { hex: hex || colors.light, strength: power / 100 };
}

// Only include appearance fields. Keep the stored favorite intact when a colony
// hasn't earned all its parts yet.
export function fittedFrame(data: Partial<Frame>, allowed: Equipment): Frame {
  const frame = factoryBody();
  for (const key of Object.keys(dimensions) as (keyof typeof dimensions)[]) {
    const value = data[key];
    if (value !== undefined && Number.isFinite(value))
      frame[key] = Math.max(80, Math.min(130, value));
  }
  for (const key of Object.keys(weathering) as (keyof typeof weathering)[]) {
    const value = data[key];
    if (value !== undefined && Number.isFinite(value))
      frame[key] = Math.max(0, Math.min(100, value));
  }
  for (const key of Object.keys(channels) as (keyof typeof channels)[]) {
    const value = data[key];
    if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) frame[key] = value;
  }
  for (const key of Object.keys(allowed) as (keyof Equipment)[]) {
    const value = data[key];
    if (typeof value === 'string' && (allowed[key] as Record<string, string>)[value] === '')
      frame[key] = value;
  }
  fitShell(frame, data);
  return frame;
}

export function readFrame(value: unknown, allowed: Equipment) {
  if (!value || typeof value !== 'object') throw Error('Missing Terr-A recipe');
  // v1 favorites predate the independent visor, pauldrons, chest and patina.
  const defaults = factoryBody();
  const source = {
    titanium: defaults.titanium,
    glass: defaults.glass,
    shoulders: defaults.shoulders,
    visor: defaults.visor,
    core: defaults.core,
    dust: defaults.dust,
    wear: defaults.wear,
    ...value,
  } as Frame;
  for (const key of Object.keys(channels) as (keyof typeof channels)[]) {
    if (typeof source[key] !== 'string' || !/^#[0-9a-f]{6}$/i.test(source[key]))
      throw Error('Invalid color');
  }
  for (const key of Object.keys({ ...dimensions, ...weathering }) as (
    | keyof typeof dimensions
    | keyof typeof weathering
  )[]) {
    if (!Number.isFinite(source[key])) throw Error('Invalid measurement');
  }
  for (const key of Object.keys(allowed) as (keyof Equipment)[]) {
    if (typeof source[key] !== 'string' || !Object.hasOwn(allowed[key], source[key]))
      throw Error('Unknown module');
  }
  fitShell(defaults, source, true);
  return fittedFrame(source, allowed);
}

export function favoriteName(paint: string, names: string[]) {
  const color = paint.toLowerCase();
  const legacyPaint: Record<string, string> = {
    '#db612e': 'Ochre red',
    '#54c9c6': 'Lagoon',
    '#de573a': 'Vermilion',
  };
  const swatch = Object.entries(paints).find(([, hex]) => hex === color)?.[0];
  const base = 'Terr-A ' + (legacyPaint[color] ?? swatch ?? color.toUpperCase());
  const used = new Set(names.map((name) => name.toLowerCase()));
  let title = base;
  for (let i = 2; used.has(title.toLowerCase()); i++) title = base + ' ' + i;
  return title;
}
