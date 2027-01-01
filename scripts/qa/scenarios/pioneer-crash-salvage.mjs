import { observe, identity, reachWreck, craterProfile } from './pioneer-crash-recovery.mjs';
import { face } from './pioneer-boarding.mjs';

let original, crater;
export default {
  mode: 'fixture',
  timeout: 480000,
  hypothesis:
    'Continuing the retained crash save allows the replacement robot to locate the wreck, collect every original stack through the ordinary target action and retain the crater, achievement and inventory on reload.',
  async run(qa) {
    qa.note(
      'Continuation of a real player-input crash fixture. No new location, resource grants or state changes.'
    );
    const initial = await observe(qa.page);
    original = initial.wrecks?.wrecks[0]?.items;
    qa.check(
      'retained-wreck',
      qa.resumed &&
        initial.items.length === 0 &&
        original?.length > 0 &&
        initial.ship.craterAchievement,
      initial
    );
    crater = await craterProfile(qa.page);
    qa.log('crater-profile', crater);
    await qa.walk();
    for (const view of ['overview', 'orbit', 'ground']) {
      await qa.view(view);
      await qa.checkpoint('crater-' + view);
    }
    await reachWreck(qa);
    let aimed;
    for (const yawOffset of [0, -0.15, 0.15, -0.3, 0.3]) {
      for (const pitch of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6]) {
        const s = await observe(qa.page),
          dx = s.box.x - s.foot.x,
          dz = s.box.z - s.foot.z;
        await face(qa, Math.atan2(dx, dz) + yawOffset, pitch);
        await qa.page.waitForTimeout(300);
        aimed = await observe(qa.page);
        if (aimed.actions.some((a) => /Recover belongings/.test(a.text) && !a.disabled)) break;
      }
      if (aimed.actions.some((a) => /Recover belongings/.test(a.text) && !a.disabled)) break;
    }
    await qa.checkpoint('wreck-target');
    qa.check(
      'recovery-action',
      aimed.actions.some((a) => /Recover belongings/.test(a.text) && !a.disabled),
      aimed.actions
    );
    await qa.page.keyboard.press('KeyF');
    await qa.page.waitForFunction(
      () => window.__colonyStores().get('inventory').items.length > 0,
      null,
      { timeout: 30000 }
    );
    const recovered = await observe(qa.page);
    await qa.checkpoint('recovered');
    qa.check(
      'exact-stacks-recovered',
      JSON.stringify(identity(recovered.items)) === JSON.stringify(identity(original)) &&
        recovered.wrecks.wrecks[0].items.length === 0,
      recovered
    );
  },
  async afterReload(qa) {
    const after = await observe(qa.page),
      savedCrater = await craterProfile(qa.page);
    await qa.checkpoint('recovered-reloaded');
    qa.check(
      'saved-recovery',
      after.ship.craterAchievement &&
        after.wrecks.wrecks[0].items.length === 0 &&
        JSON.stringify(identity(after.items)) === JSON.stringify(identity(original)),
      after
    );
    qa.check(
      'saved-crater',
      ['center', 'east', 'west', 'north', 'south'].every(
        (k) => Number.isFinite(savedCrater[k]) && Math.abs(savedCrater[k] - crater[k]) < 0.02
      ),
      { crater, savedCrater }
    );
  },
};
