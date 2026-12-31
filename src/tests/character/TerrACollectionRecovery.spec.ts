import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { collectionRig } from '../helpers/CollectionRig';
import { settlingCollection } from '@/models/common/character/ToolMotion';
import { mountTerrA } from '@/models/common/character/TerrA';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { nextTick } from 'vue';
import { Color3, AnimationGroup } from '@babylonjs/core';

afterEach(() => vi.restoreAllMocks());
it.each([
  'settle',
  'precontact-settle',
  'jump',
  'roll',
  'removed-target',
  'hard-landing',
  'tool-switch',
  'tool-jump',
] as const)('preserves an accepted result while prioritizing %s', async (mode) => {
  setActivePinia(createPinia());
  const players = usePlayerStore();
  players.setPlayerId('recovery');
  players.addPlayer('recovery', Color3.White());
  let clock = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const rig = await collectionRig();
  try {
    const landing = new AnimationGroup('JumpFinish_recovery', rig.scene);
    let landingActive = false;
    Object.defineProperty(landing, 'isPlaying', { get: () => landingActive });
    const fit = mountTerrA(rig.root, rig.skeleton, [...rig.groups, landing])!;
    const result = rig.request(true);
    for (let ms = 0; ms <= 380; ms += 10) {
      clock = 1 + ms;
      rig.reset();
      fit(0, mode === 'precontact-settle' ? 0.8 : 0);
      rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
    }
    expect(await result).toBe(true);
    if (mode === 'jump') players.getPlayer('recovery')!.move.jumpRunning = true;
    if (mode === 'removed-target') rig.target.dispose();
    if (mode === 'hard-landing') {
      landingActive = true;
      landing.weight = 1;
    }
    if (mode === 'tool-switch' || mode === 'tool-jump') {
      const inventory = useInventoryStore();
      inventory.items.push({
        ...inventory.createItemFromId('pickaxe')!,
        stackId: 'test-pickaxe',
        position: { type: 'hotbar', index: 0 },
      });
      inventory.activeHotbarSlot = 0;
      await nextTick();
      if (mode === 'tool-jump') players.getPlayer('recovery')!.move.jumpRunning = true;
    }
    clock = 451;
    rig.reset();
    const arm = rig.skeleton.bones.find((b) => b.name.endsWith(':RightArm'))!.getTransformNode()!;
    const before = arm.rotationQuaternion!.clone();
    fit(mode === 'roll' ? 0.1 : 0, mode === 'settle' ? 0.2 : 0);
    if (mode === 'tool-jump')
      expect(Math.abs(before.dot(arm.rotationQuaternion!))).toBeLessThan(0.999);
    if (['jump', 'roll', 'hard-landing', 'tool-switch', 'tool-jump'].includes(mode))
      expect(rig.snapshot()).toBeNull();
    else expect(rig.snapshot()?.phase).toBe('recover');
  } finally {
    rig.dispose();
  }
});

it.each([0.24, 0.26])('bounds shallow support at %s m', async (gap) => {
  const rig = await collectionRig();
  try {
    void rig.request();
    rig.root.position.y += gap;
    expect(settlingCollection(rig.scene)).toBe(gap < 0.25);
  } finally {
    rig.dispose();
  }
});
it('rejects an unsupported collection pose', async () => {
  const rig = await collectionRig();
  try {
    void rig.request();
    rig.scene.getMeshByName('audit-slope')!.dispose();
    expect(settlingCollection(rig.scene)).toBe(false);
  } finally {
    rig.dispose();
  }
});
