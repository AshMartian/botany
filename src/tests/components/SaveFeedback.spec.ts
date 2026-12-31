import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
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

// Workshop body-part groups use v-show, so their large hidden option tree is
// still mounted. Keep role/name checks in the region this save test exercises.
function workshopRegion(view: { container: Element }, selector: string) {
  const region = view.container.querySelector<HTMLElement>(selector);
  if (!region) throw Error('Missing workshop region: ' + selector);
  return within(region);
}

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
  const slide = workshopRegion(view, '.edges').getByRole('slider', {
    name: 'Edge rounding',
  }) as HTMLInputElement;
  const undo = workshopRegion(view, '[aria-label="Workshop tools"]').getByRole('button', {
    name: 'Undo',
  });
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
  const slider = () =>
    workshopRegion(view, '.edges').getByRole('slider', {
      name: 'Edge rounding',
    }) as HTMLInputElement;
  const favorite = () =>
    workshopRegion(view, '[aria-label="Workshop tools"]').getByRole('button', {
      name: 'Favorite',
    });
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
    expect(favorite().hasAttribute('disabled')).toBe(true);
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
    await fireEvent.click(favorite());
    await vi.waitFor(() => expect(feedback.textContent).toMatch(/Saved/));
    expect((await db.readJSON('terraform-terr-a-favorites-v1'))[0].frame.bevel).toBe(expected);
  } finally {
    release();
    failure?.mockRestore();
    view.unmount();
    feedback.remove();
  }
});

const favoriteKey = 'terraform-terr-a-favorites-v1';
it.each(
  ['create', 'replace', 'remove'].flatMap((op) => [true, false].map((reject) => ({ op, reject })))
)('keeps pending favorite $op across remount (reject=$reject)', async ({ op, reject }) => {
  const feedback = document.createElement('div');
  feedback.id = 'workshop-feedback';
  document.body.append(feedback);
  const client = gameSaves(),
    db = client.database(inventorySchema);
  const { factoryBody } = await import('@/models/common/character/Workshop');
  const { saveRecord } = await import('@/services/GameRecords');
  const old = { name: 'Mars', frame: { ...factoryBody(), bevel: 80 } };
  if (op !== 'create') await saveRecord(favoriteKey, [old]);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  let view = render(RobotWorkshop);
  // The remounted workshop has a large unrelated control tree. Keep this
  // persistence test scoped to its explicitly labelled input rather than
  // repeatedly walking every body-part label on each state assertion.
  const name = () => {
    const input = view.container.querySelector<HTMLInputElement>('input[aria-label="Design name"]');
    if (!input) throw Error('Missing Design name input.');
    return input;
  };
  const button = () =>
    view.container.querySelector<HTMLButtonElement>(
      op === 'remove' ? '[aria-label="Remove Mars"]' : '.favorites form button'
    )!;
  if (op !== 'remove') await fireEvent.update(name(), 'Mars');
  if (op === 'replace') {
    confirm.mockReturnValueOnce(false);
    await fireEvent.click(button());
    expect(await db.readJSON(favoriteKey)).toEqual([old]);
  }
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const block = db.transaction(() => gate);
  const fail = reject ? failRecord(favoriteKey) : undefined;
  try {
    await fireEvent.click(button());
    view.unmount();
    view = render(RobotWorkshop);
    expect(button().hasAttribute('disabled')).toBe(true);
    expect(feedback.textContent).toContain('Saving');
    if (!reject) await fireEvent.update(name(), 'Newer');
    release();
    await block;
    // The block's receipt precedes the queued favorite transaction. Drain its
    // actual worker action before inspecting the remount's save feedback.
    await client.flush().catch((error) => {
      if (!reject) throw error;
    });
    await vi.waitFor(() => expect(feedback.textContent).not.toContain('Saving'));
    if (reject) {
      expect(await db.readJSON(favoriteKey)).toEqual(op === 'create' ? undefined : [old]);
      expect(feedback.textContent).toContain('Favorites not saved');
      if (op !== 'remove') expect(name().value).toBe('Mars');
      await fireEvent.click(button());
      await vi.waitFor(() => expect(feedback.textContent).not.toContain('Saving'));
    } else expect(name().value).toBe('Newer');
    const result = await db.readJSON(favoriteKey);
    if (op === 'remove') expect(result).toEqual([]);
    else expect(result).toMatchObject([{ name: 'Mars', frame: { bevel: 100 } }]);
    expect(view.container.querySelector('nav')?.textContent).toContain(
      'Favorites (' + result.length + ')'
    );
    expect(confirm).toHaveBeenCalledTimes(
      op === 'create' ? 0 : (op === 'replace' ? 2 : 1) + Number(reject)
    );
  } finally {
    release();
    fail?.mockRestore();
    view.unmount();
    feedback.remove();
  }
});

it('keeps solo storage recovery separate from safe direct room recovery', async () => {
  const { default: SaveLoading } = await import('@/views/gui/SaveLoading.vue');
  const { colonyLoadFailure } = await import('@/services/shared/WorldScope');
  const view = render(SaveLoading, { props: { failed: true } });
  expect(view.getByRole('button', { name: 'Reload' })).toBeTruthy();
  expect(view.getByRole('status').textContent).toContain('Check device storage');
  expect(view.queryByRole('button', { name: 'Main menu' })).toBeNull();
  for (const [message, expected] of [
    ['Invalid colony code.', 'Colony not found'],
    ['This player could not be resumed.', 'resume your explorer'],
    ['Failed to fetch', 'reach the colony'],
    ['unexpected credential', 'load this colony'],
  ]) {
    await view.rerender({ failed: true, roomFailure: colonyLoadFailure(Error(message)) });
    expect(view.getByRole('status').textContent).toContain(expected);
    expect(view.getByRole('status').textContent).not.toContain('unexpected credential');
    expect(view.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Main menu' })).toBeTruthy();
  }
});
