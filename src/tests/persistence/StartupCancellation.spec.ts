import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { it, expect, vi } from 'vitest';
import { usePlayerStore } from '@/stores/playerStore';
import PlayerSelf from '@/models/playerSelf/Player';

const setup = vi.hoisted(() => ({
  loaded: () => undefined as void,
  camera: vi.fn(),
  controller: vi.fn(),
  move: vi.fn(),
}));
vi.mock('@/models/common/Body', () => ({ default: class {} }));
vi.mock('@/models/common/character/Character', () => ({
  default: class {
    load(callback: () => void) {
      setup.loaded = callback;
    }
  },
}));
vi.mock('@/models/playerSelf/Camera', () => ({ default: setup.camera }));
vi.mock('@/models/playerSelf/Controller', () => ({ default: setup.controller }));
vi.mock('@/models/playerSelf/Move', () => ({ default: setup.move }));

it('does not install camera or controls from a cancelled character load', () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('cancelled');
  const complete = vi.fn();
  let current = true;
  PlayerSelf.init(complete, () => current);
  current = false;
  setup.loaded();
  expect(complete).toHaveBeenCalledOnce();
  expect(setup.camera).not.toHaveBeenCalled();
  expect(setup.controller).not.toHaveBeenCalled();
  expect(setup.move).not.toHaveBeenCalled();
});
