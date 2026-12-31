import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { failRecord, freshStorage } from '../persistence/gameStorage';
import { gameSaves, inventorySchema } from '@/services/GameSaves';
import { useColonyStore } from '@/stores/colonyStore';
import { useAppStore } from '@/stores/appStore';
import MenuLevel from '@/views/gui/MenuLevel.vue';
import RobotWorkshop from '@/views/gui/RobotWorkshop.vue';

freshStorage();
beforeEach(() => {
  setActivePinia(createPinia());
});

it.each(['resume', 'settings'])('invalidates an obsolete menu exit across %s', async (path) => {
  const app = useAppStore();
  app.menuOpen = true;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const go = vi.spyOn(app, 'goToMainPage');
  const savePosition = vi.fn(async () => {
    await gate;
    if (path === 'settings') throw Error('cancelled');
  });
  const menu = render(MenuLevel, { props: { savePosition } });
  await fireEvent.click(menu.getByRole('button', { name: 'Return to main menu' }));
  expect(menu.getByRole('button', { name: /Saving/ }).hasAttribute('disabled')).toBe(true);
  if (path === 'settings') {
    await fireEvent.click(menu.getByRole('button', { name: 'Settings' }));
    await fireEvent.click(menu.getByRole('button', { name: /Back/ }));
  } else {
    await fireEvent.click(menu.getByRole('button', { name: 'Resume mission' }));
    app.menuOpen = true;
  }
  release();
  await menu.findByRole('button', { name: 'Return to main menu' });
  expect(go).not.toHaveBeenCalled();
  expect(savePosition).toHaveBeenCalledTimes(1);
  expect(menu.queryByRole('alert')).toBeNull();
});

it('keeps confirmed history across an overlapping rejected preview and a rejected undo', async () => {
  const feedback = document.createElement('div');
  feedback.id = 'workshop-feedback';
  document.body.append(feedback);
  const colony = useColonyStore();
  const view = render(RobotWorkshop);
  const read = () => gameSaves().database(inventorySchema).readJSON('terraform-colony-v1');
  const slide = view.getByRole('slider', { name: 'Edge rounding' }) as HTMLInputElement;
  const undo = view.getByRole('button', { name: 'Undo' });
  const revise = async (value: number) => {
    await fireEvent.update(slide, String(value));
    await fireEvent.change(slide);
  };
  const settle = async () => {
    await gameSaves()
      .flush()
      .catch(() => undefined);
    await vi.waitFor(() => expect(feedback.textContent).not.toContain('Saving'));
  };
  try {
    await revise(110);
    await settle();
    expect((await read()).bevel).toBe(110);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocker = gameSaves().withCommand('inventory', () => gate);
    const reject = failRecord();
    try {
      await revise(120);
      await revise(130);
      expect(slide.value).toBe('130');
      expect(undo.hasAttribute('disabled')).toBe(true);
    } finally {
      release();
      await blocker;
      await settle();
      reject.mockRestore();
    }
    expect(slide.value).toBe('130');
    expect((await read()).bevel).toBe(130);
    expect(feedback.textContent).not.toContain('not saved');
    failRecord();
    await fireEvent.click(undo);
    await settle();
    expect(slide.value).toBe('130');
    expect(feedback.textContent).toContain('Design not saved');
    expect(undo.hasAttribute('disabled')).toBe(false);
    await fireEvent.click(undo);
    await settle();
    expect(slide.value).toBe('110');
    expect((await read()).bevel).toBe(110);
    expect(colony.data.bevel).toBe(110);
    expect(undo.hasAttribute('disabled')).toBe(false);
  } finally {
    view.unmount();
    feedback.remove();
  }
});

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])('keeps a pending workshop edit through reopen (reject=%s, newer=%s)', async (reject, newer) => {
  const feedback = document.createElement('div');
  feedback.id = 'workshop-feedback';
  document.body.append(feedback);
  const colony = useColonyStore();
  await colony.edit((data) => {
    data.bevel = 100;
  });
  const client = gameSaves();
  let view = render(RobotWorkshop);
  const slider = () => view.getByRole('slider', { name: 'Edge rounding' }) as HTMLInputElement;
  const revise = async (value: number) => {
    await fireEvent.update(slider(), String(value));
    await fireEvent.change(slider());
  };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocker = client.withCommand('inventory', () => gate);
  const failure = reject ? failRecord() : undefined;
  try {
    await revise(101);
    view.unmount();
    view = render(RobotWorkshop);
    expect(slider().value).toBe('101');
    expect(view.getByRole('button', { name: 'Favorite' }).hasAttribute('disabled')).toBe(true);
    if (newer) await revise(102);
    release();
    await blocker;
    await vi.waitFor(() => expect(feedback.textContent).not.toContain('Saving'));
    const expected = newer ? 102 : reject ? 100 : 101;
    expect(slider().value).toBe(String(expected));
    expect(colony.preview?.bevel).toBe(expected);
    expect(colony.data.bevel).toBe(expected);
    const db = client.database(inventorySchema);
    expect((await db.readJSON('terraform-colony-v1')).bevel).toBe(expected);
    await fireEvent.click(view.getByRole('button', { name: 'Favorite' }));
    await vi.waitFor(() => expect(feedback.textContent).toMatch(/Saved/));
    expect((await db.readJSON('terraform-terr-a-favorites-v1'))[0].frame.bevel).toBe(expected);
  } finally {
    release();
    failure?.mockRestore();
    view.unmount();
    feedback.remove();
  }
});
