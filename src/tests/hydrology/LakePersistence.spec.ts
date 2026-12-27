import { afterEach, describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  LakeRepository,
  readSavedLake,
  type SavedLake,
} from '../../prototypes/raisedLake/persistence';

const repositories: LakeRepository[] = [];
function repository() {
  const repo = new LakeRepository(new IDBFactory());
  repositories.push(repo);
  return repo;
}
const save = (): SavedLake => ({
  version: 1,
  savedAt: '2026-12-27T05:00:00Z',
  paused: true,
  speed: 4,
  revision: 8,
  model: {
    marker: 'finite-water',
    time: 17.125,
    depth: [0, 2.141592653589793, 1e-9],
    momentum: [-0.1234567890123456, 0, 3.14],
  },
});
afterEach(async () => {
  await Promise.all(repositories.splice(0).map((r) => r.close()));
});

describe('isolated atomic lake checkpoints', () => {
  it('prevents a stale second tab from replacing a newer committed checkpoint', async () => {
    const factory = new IDBFactory();
    const a = new LakeRepository(factory);
    const b = new LakeRepository(factory);
    repositories.push(a, b);
    await a.save(save());
    const stale = await b.load();
    const newer = { ...save(), revision: 9, model: { marker: 'new work', time: 25 } };
    await a.save(newer);
    await expect(b.save(stale)).rejects.toThrow('newer lake');
    expect(await a.load()).toEqual(newer);
    expect(await b.load()).toEqual(newer);
    const continued = {
      ...newer,
      revision: 10,
      model: { marker: 'continued after reload', time: 30 },
    };
    await b.save(continued);
    expect(await a.load()).toEqual(continued);
  });
  it('does not blindly overwrite an existing save from a writer that has never loaded it', async () => {
    const factory = new IDBFactory();
    const a = new LakeRepository(factory);
    const b = new LakeRepository(factory);
    repositories.push(a, b);
    await a.save(save());
    await expect(b.save({ ...save(), revision: 99 })).rejects.toThrow('newer lake');
    expect(await a.load()).toEqual(save());
  });
  it('returns no save before the first explicit commit', async () => {
    expect(await repository().load()).toBeNull();
  });
  it('round-trips precise water/momentum values and commits a detached copy', async () => {
    const repo = repository();
    const original = save();
    await repo.save(original);
    (original.model as { depth: number[] }).depth[1] = 999;
    expect(await repo.load()).toEqual(save());
  });
  it('retains the prior checkpoint when a new put cannot be cloned', async () => {
    const repo = repository();
    await repo.save(save());
    const broken = { ...save(), revision: 9, model: { callback: () => undefined } };
    await expect(repo.save(broken)).rejects.toThrow();
    expect(await repo.load()).toEqual(save());
  });
  it('rejects unsupported or incomplete envelopes without replacing the saved world', async () => {
    const repo = repository();
    await repo.save(save());
    for (const broken of [
      null,
      { ...save(), version: 2 },
      { ...save(), speed: 8 },
      { ...save(), savedAt: 'unknown' },
      { ...save(), revision: NaN },
      { ...save(), model: null },
    ])
      await expect(repo.save(broken)).rejects.toThrow();
    expect(await repo.load()).toEqual(save());
  });
  it('validates the checkpoint envelope before model restoration', () => {
    expect(() => readSavedLake({ version: 1 })).toThrow('damaged');
    expect(() => readSavedLake({ ...save(), paused: 'false' })).toThrow('damaged');
  });
});
