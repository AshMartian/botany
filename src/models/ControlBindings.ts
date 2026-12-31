export const commands = ['F', 'E', 'Power'] as const;
export type Command = (typeof commands)[number];
export const titles = { F: 'Open console', E: 'Quick action', Power: 'Toggle standby' };
export const keys = ['F', 'E', 'H', 'J', 'K', 'L', 'O', 'Q', 'U', 'Y', 'Z'];
export const padButtons = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT'];
export const choices = { key: keys, pad: padButtons };
export type Device = keyof typeof choices;
export type Bindings = Record<Device, Record<Command, string>>;

export function validBindings(value: unknown): value is Bindings {
  const saved = value as Bindings;
  for (const device of ['key', 'pad'] as const) {
    const used = new Set<string>();
    for (const id of commands) {
      const item = saved?.[device]?.[id];
      if (item === '') continue;
      if (!choices[device].includes(item) || used.has(item)) return false;
      used.add(item);
    }
  }
  return true;
}
export function validQuestId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 240;
}
