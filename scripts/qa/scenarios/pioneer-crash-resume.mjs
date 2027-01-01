import { observe, identity, reachWreck } from './pioneer-crash-recovery.mjs';
import { face } from './pioneer-boarding.mjs';
import { waitShip } from './pioneer-mission.mjs';

let original;
async function profile(page) {
  return page.evaluate(async () => {
    const { savedRecord } = await import('/src/services/GameRecords.ts');
    const { default: W } = await import('/src/models/terrain/WorldManager.ts');
    const anchor = savedRecord('terraform-pioneer-wrecks-v1').wrecks[0].anchor;
    const local = W.toEngine(anchor);
    const sample = (dx, dz) =>
      window.terrainManager.sampleHeightAtEngine(local.x + dx, local.z + dz)?.y;
    const quests = window.__colonyStores().get('quests');
    return {
      center: sample(0, 0),
      east: sample(22, 0),
      west: sample(-22, 0),
      north: sample(0, 22),
      south: sample(0, -22),
      achievement: quests.objectives.find((q) => q.id === 'pioneer-crater'),
    };
  });
}

export default {
  mode: 'fresh',
  timeout: 360000,
  hypothesis:
    'Reloading the retained crash during replacement selection preserves its wreck and crater, permits a new nearby landing and exact pack recovery, and retains crater and recovery after another reload.',
  async onArrival(qa) {
    const { page, check } = qa;
    qa.note(
      'Continuation of the prior fixture crash checkpoint; no new grants or location changes. This is not a fresh-save economy claim.'
    );
    const state = await observe(page);
    original = state.wrecks?.wrecks[0]?.items;
    check(
      'reload-resumes-replacement',
      state.ship.replacementPending && state.items.length === 0 && original?.length > 0,
      state
    );
    const movie = page.locator('.arrival');
    if (await movie.isVisible()) {
      const skip = movie.getByRole('button', { name: /skip/i });
      if (await skip.isVisible()) await skip.click();
    }
    await page.locator('.orbital-map[data-arrival="true"]').waitFor({ timeout: 90000 });
    await qa.checkpoint('reopened-arrival');
    const wreck = page.getByRole('button', { name: /Locate wreck/ });
    await wreck.waitFor({ timeout: 30000 });
    await wreck.click();
    await page.waitForTimeout(1200);
    const accept = page.getByRole('checkbox', { name: /Accept future|Proceed with unverified/ });
    if (await accept.isVisible()) await accept.check();
    await qa.checkpoint('chosen-wreck');
    await page.getByRole('button', { name: 'Land here', exact: true }).click();
    await waitShip(qa, (s) => s.arrivalSeen && !s.cinematic && !s.busy, 90000);
    await qa.checkpoint('replacement-landed');
  },
  async run(qa) {
    await qa.walk();
    const before = await profile(qa.page);
    qa.log('crater-profile', before);
    qa.check(
      'crater-and-achievement',
      Number.isFinite(before.center) &&
        [before.east, before.west, before.north, before.south].filter(
          (v) => Number.isFinite(v) && v > before.center + 1
        ).length >= 3 &&
        before.achievement?.complete === true,
      before
    );
    this.crater = before;
    for (const view of ['overview', 'orbit', 'ground']) {
      await qa.view(view);
      await qa.checkpoint('crater-' + view);
    }
    await reachWreck(qa);
    let aimed;
    for (const pitch of [0, 0.2, -0.2, 0.4, -0.4]) {
      const s = await observe(qa.page),
        dx = s.box.x - s.foot.x,
        dz = s.box.z - s.foot.z;
      await face(qa, Math.atan2(dx, dz), pitch);
      await qa.page.waitForTimeout(400);
      aimed = await observe(qa.page);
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
      JSON.stringify(identity(recovered.items)) === JSON.stringify(identity(original)),
      recovered
    );
    qa.check('wreck-empty', recovered.wrecks.wrecks[0].items.length === 0, recovered.wrecks);
  },
  async afterReload(qa) {
    const current = await observe(qa.page),
      crater = await profile(qa.page);
    await qa.checkpoint('recovered-reloaded');
    qa.check(
      'saved-recovery',
      current.ship.craterAchievement &&
        current.wrecks.wrecks[0].items.length === 0 &&
        JSON.stringify(identity(current.items)) === JSON.stringify(identity(original)),
      current
    );
    qa.check(
      'saved-crater',
      ['center', 'east', 'west', 'north', 'south'].every(
        (k) => Number.isFinite(crater[k]) && Math.abs(crater[k] - this.crater[k]) < 0.02
      ),
      { before: this.crater, after: crater }
    );
  },
};
