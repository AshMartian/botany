import { afterEach, expect, it, vi } from 'vitest';
import { collectionRig } from '../helpers/CollectionRig';

afterEach(() => vi.restoreAllMocks());

it('reports the pose actually applied across a delayed contact frame rather than advancing from observer time', async () => {
  let clock = 1;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const rig = await collectionRig();
  try {
    let accepted = false;
    const result = rig.request(true).then((ok) => {
      accepted = ok;
      return ok;
    });
    expect(rig.snapshot()).toBeNull();
    clock = 31;
    rig.reset();
    rig.motion();
    const anticipation = rig.snapshot();
    expect(anticipation?.phase).toBe('anticipate');
    clock = 501;
    // A diagnostic read and wall-clock advance cannot invent another rendered pose.
    expect(rig.snapshot()).toEqual(anticipation);
    expect(accepted).toBe(false);
    rig.reset();
    rig.motion();
    const contact = rig.snapshot();
    expect(contact).toMatchObject({ action: 'Scoop', phase: 'reach', contactDue: true, drive: 1 });
    expect(accepted).toBe(false);
    rig.scene.onAfterRenderObservable.notifyObservers(rig.scene);
    expect(await result).toBe(true);
    clock = 601;
    expect(rig.snapshot()).toEqual(contact);
    rig.reset();
    rig.motion();
    expect(rig.snapshot()?.phase).toBe('recover');
    const copied = rig.snapshot()!;
    copied.drive = 999;
    copied.target.x = 999;
    expect(rig.snapshot()?.drive).not.toBe(999);
    expect(rig.snapshot()?.target.x).not.toBe(999);
  } finally {
    rig.dispose();
  }
});
