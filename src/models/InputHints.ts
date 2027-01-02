import type { Bindings, Command } from './ControlBindings';

export type ControllerFamily = 'xbox' | 'playstation';
export const interfaceBindings = {
  select: { key: 'Enter', pad: 'A' },
  back: { key: 'Esc', pad: 'B' },
  place: { key: 'F', pad: 'A' },
  mission: { key: 'Enter', pad: 'Menu' },
  inventory: { key: 'I', pad: 'View' },
  construction: { key: 'N', pad: 'Up' },
  rotateLeft: { key: 'Z', pad: 'LB' },
  rotateRight: { key: 'R', pad: 'RB' },
} as const;
export type InterfaceAction = keyof typeof interfaceBindings;
export function inputBinding(
  action: InterfaceAction | Command,
  bindings?: Bindings,
  selectButton: 'A' | 'RT' = 'A'
) {
  if (action === 'select') return { key: 'Enter', pad: selectButton };
  if (action in interfaceBindings) return interfaceBindings[action as InterfaceAction];
  return bindings
    ? { key: bindings.key[action as Command], pad: bindings.pad[action as Command] }
    : { key: '', pad: '' };
}
export function controllerLabel(button: string, family: ControllerFamily) {
  if (family !== 'playstation') return button;
  return (
    (
      {
        A: 'Cross',
        B: 'Circle',
        X: 'Square',
        Y: 'Triangle',
        LB: 'L1',
        RB: 'R1',
        LT: 'L2',
        RT: 'R2',
        View: 'Create',
        Menu: 'Options',
      } as Record<string, string>
    )[button] ?? button
  );
}
