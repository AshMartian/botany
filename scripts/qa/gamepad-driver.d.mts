import type { Locator, Page } from '@playwright/test';
export class GamepadDriver {
  constructor(
    page: Page,
    log?: (event: string, detail?: unknown) => void,
    family?: 'xbox' | 'playstation'
  );
  page: Page;
  actions: number;
  family: 'xbox' | 'playstation';
  avoidNavigationButton: 4 | 5 | null;
  install(): Promise<void>;
  button(index: number, pressed: boolean): Promise<void>;
  tap(index: number): Promise<void>;
  frames(): Promise<void>;
  axes(x?: number, y?: number, rx?: number, ry?: number): Promise<void>;
  reconnect(family: 'xbox' | 'playstation'): Promise<void>;
  focus(control: Locator): Promise<void>;
  activate(control: Locator): Promise<void>;
  pointer(on: boolean): Promise<void>;
  movePointer(x: number, y: number): Promise<void>;
  pick(x: number, y: number): Promise<void>;
  drag(x: number, y: number, dx: number, dy: number): Promise<void>;
  choose(control: Locator, value: string): Promise<void>;
  physicalInputs(): Promise<{ type: string; key?: string }[]>;
  walkTo(target: { x: number; z: number }, radius?: number): Promise<void>;
}
