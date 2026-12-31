import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it, vi } from 'vitest';
import { gameSaves, inventorySchema, setGameSaveClient } from '@/services/GameSaves';
import { hydrateRecords } from '@/services/GameRecords';
import { SaveClient } from '@/services/saves';
import { gameValidators } from '@/services/saves/gameValidators';
import { usePlaytestStore } from '@/stores/playtestStore';
import { failRecord, freshStorage } from './gameStorage';
import { TestSavePort, createTestGameClient } from './testTransport';

freshStorage();

const key = 'terraform-playtest-v1';

async function reload() {
  setGameSaveClient(createTestGameClient());
  await hydrateRecords();
  setActivePinia(createPinia());
  return usePlaytestStore();
}

async function holdFirstFeedback() {
  const port = new TestSavePort(gameValidators);
  setGameSaveClient(new SaveClient(port));
  setActivePinia(createPinia());
  const play = usePlaytestStore();
  expect(await play.start()).toBe(true);
  // Hold the response only after the real native transaction has completed.
  const respond = port.respond.bind(port);
  let release: (() => void) | undefined;
  vi.spyOn(port, 'respond').mockImplementation((reply) => {
    if (
      !release &&
      reply.kind === 'output' &&
      reply.chunk.tokens.some((token) => token[0] === 'value' && token[2] === 'committed')
    ) {
      release = () => respond(reply);
    } else respond(reply);
  });
  play.editFeedback('first');
  const first = play.persist();
  await vi.waitFor(() => expect(release).toBeDefined());
  return { play, first, release: () => release?.(), port };
}

it.each(['second', ''])(
  'confirms successive solo feedback %j before flush and reload',
  async (text) => {
    const { play, first, release } = await holdFirstFeedback();
    play.editFeedback(text);
    const settled = vi.fn();
    const second = play.persist().then((ok) => {
      settled();
      return ok;
    });
    const flushed = gameSaves().flush();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    const early = settled.mock.calls.length;
    release();
    await flushed;
    expect(early).toBe(0);
    expect(play.feedbackBase).toBe(text);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(play.record?.feedback).toBe(text);
    expect(play.conflict).toBeNull();
    expect(play.storageMessage).toBe('');
    expect((await gameSaves().database(inventorySchema).readJSON(key)).feedback).toBe(text);
    expect((await reload()).record?.feedback).toBe(text);
  }
);

it('fences queued feedback and its export from a replacement client with the same ID', async () => {
  const { play, first, release } = await holdFirstFeedback();
  const clicked = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => undefined);
  play.editFeedback('second');
  const second = play.persist();
  const exporting = play.download();
  const replacement = await reload();
  release();
  expect(await Promise.all([first, second])).toEqual([false, false]);
  await exporting;
  expect(clicked).not.toHaveBeenCalled();
  expect(replacement.record).toMatchObject({ id: play.record?.id, feedback: 'first' });
  expect((await reload()).record?.feedback).toBe('first');
});

it('retains a failed latest feedback draft and exposes the storage failure to flush', async () => {
  const { play, first, release } = await holdFirstFeedback();
  failRecord(key);
  play.editFeedback('second');
  const second = play.persist();
  const flush = expect(gameSaves().flush()).rejects.toThrow();
  release();
  expect(await Promise.all([first, second])).toEqual([true, false]);
  await flush;
  expect(play.storageMessage).toContain('Could not save');
  expect(play.record?.feedback).toBe('second');
  expect((await reload()).record?.feedback).toBe('first');
});

it('never replays queued feedback after an uncertain first receipt', async () => {
  const { play, first, port } = await holdFirstFeedback();
  play.editFeedback('second');
  const second = play.persist();
  port.onmessageerror?.(new MessageEvent('messageerror'));
  expect(await Promise.all([first, second])).toEqual([false, false]);
  expect(play.storageMessage).toContain('Could not save');
  expect(play.record?.feedback).toBe('second');
  expect(gameSaves().unavailable).toBe(true);
  await expect(gameSaves().flush()).rejects.toThrow('Reload');
  expect((await reload()).record?.feedback).toBe('first');
});
