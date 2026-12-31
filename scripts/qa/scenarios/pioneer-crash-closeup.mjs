import { observe, reachWreck, craterProfile } from './pioneer-crash-recovery.mjs';

export default {
  mode: 'fixture',
  timeout: 300000,
  hypothesis:
    'A normal walk to the retained wreck permits 3D overview, oblique and ground inspection of the impact bowl and accessible belongings.',
  async run(qa) {
    qa.note(
      'Continuation of the combined-revision crash checkpoint; no new location, inventory grants or simulation mutations.'
    );
    const state = await observe(qa.page);
    qa.check('retained-wreck', qa.resumed && state.wrecks?.wrecks[0]?.items.length > 0, state);
    await qa.walk();
    await reachWreck(qa);
    const profile = await craterProfile(qa.page);
    qa.log('crater-profile', profile);
    qa.check(
      'crater-present',
      Number.isFinite(profile.center) &&
        [profile.east, profile.west, profile.north, profile.south].filter(
          (v) => Number.isFinite(v) && v > profile.center + 1
        ).length >= 3,
      profile
    );
    for (const view of ['overview', 'orbit', 'ground']) {
      await qa.view(view);
      await qa.checkpoint('wreck-close-' + view);
    }
  },
};
