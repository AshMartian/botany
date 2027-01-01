import { embark } from './pioneer-flight-range.mjs';
import { face } from './pioneer-boarding.mjs';
import { waitShip } from './pioneer-mission.mjs';
import { until } from './pioneer-flight-orbit.mjs';
import { installTelemetry, readTelemetry } from '../telemetry.mjs';

// Read-only probes; all motion and gameplay commands use real input.
export async function observe(page) {
  return page.evaluate(async () => {
    const stores = window.__colonyStores();
    const ship = stores.get('personal-starship');
    const pack = stores.get('inventory');
    const player = stores.get('player');
    const wrecks = (await import('/src/services/GameRecords.ts')).savedRecord(
      'terraform-pioneer-wrecks-v1'
    );
    const foot = window.scene.getMeshByName('playerFoot_' + player.selfPlayerId);
    const box = window.scene.getMeshByName('pioneer-wreck-belongings');
    const coordinates = (v) => v && { x: v.x, y: v.y, z: v.z };
    return JSON.parse(
      JSON.stringify({
        ship: ship.$state,
        items: pack.items,
        wrecks,
        foot: coordinates(foot?.position),
        box: coordinates(box?.position),
        actions: player.interactions,
      })
    );
  });
}
export const identity = (items) => [...items].sort((a, b) => a.stackId.localeCompare(b.stackId));
export async function craterProfile(page, position) {
  return page.evaluate(async (position) => {
    const { savedRecord } = await import('/src/services/GameRecords.ts');
    const { default: W } = await import('/src/models/terrain/WorldManager.ts');
    const anchor = position ?? savedRecord('terraform-pioneer-wrecks-v1').wrecks[0].anchor;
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
  }, position);
}
export async function reachWreck(qa) {
  for (let n = 0; n < 28; n++) {
    const state = await observe(qa.page);
    if (!state.box || !state.foot)
      throw Error('Wreck crate or robot is not visible in loaded terrain.');
    const dx = state.box.x - state.foot.x,
      dz = state.box.z - state.foot.z;
    const distance = Math.hypot(dx, dz);
    qa.log('walk-to-wreck', { n, distance, foot: state.foot, box: state.box });
    if (distance < 2.5) return;
    await face(qa, Math.atan2(dx, dz));
    await qa.holdKey('KeyW', Math.min(1400, Math.max(250, (distance - 2) * 450)));
    await qa.page.waitForTimeout(200);
  }
  throw Error('Could not walk within recovery range of the wreck.');
}

export default {
  mode: 'fixture',
  location: { latitude: 16.875, longitude: -106.875 },
  inventory: { iron: 3 },
  timeout: 900000,
  hypothesis:
    'At the flat start, a real powered lift followed by an unbraked fall records a wreck and crater, starts a replacement arrival, and lets a player recover the original pack after selecting a landing near the wreck; crater, achievement and recovered items survive reload.',
  async run(qa) {
    const { page, check } = qa;
    qa.note(
      'Fixture grants only the stated start location and 3 iron. Default starting fuel. All flight, landing selection, walking and collection use player input; probes only observe.'
    );
    const initial = await observe(page);
    qa.check(
      'fixture-stock',
      initial.items.some((i) => i.id === 'iron' && i.quantity === 3),
      initial.items
    );
    qa.log('initial-pack', initial.items);
    this.startItems = initial.items;
    const baseline = await craterProfile(page, initial.ship.anchor);
    qa.log('terrain-before-impact', baseline);
    for (const view of ['overview', 'orbit', 'ground']) {
      await qa.view(view);
      await qa.checkpoint('before-' + view);
    }
    await embark(qa);
    await page.keyboard.press('KeyZ');
    const ascent = await until(qa, 'ascent', (s) => s.altitude > 20 && !s.landed, 35000, 120);
    await page.keyboard.press('KeyX');
    qa.log('power-cut', { altitude: ascent.altitude, velocity: ascent.f?.velocity });
    await qa.checkpoint('unbraked-fall');
    const deadline = Date.now() + 120000;
    let crash;
    while (Date.now() < deadline) {
      crash = await observe(page);
      if (crash.ship.pendingCrash || crash.ship.replacementPending || crash.ship.selectingLanding)
        break;
      await page.waitForTimeout(200);
    }
    qa.log('impact-observed', crash);
    await qa.checkpoint('impact');
    check(
      'crash-committed',
      !!crash.ship.replacementPending && crash.wrecks?.wrecks.length === 1,
      crash
    );
    check(
      'pack-at-wreck',
      crash.items.length === 0 &&
        JSON.stringify(identity(crash.wrecks.wrecks[0].items)) ===
          JSON.stringify(identity(initial.items)),
      crash
    );
    const movie = page.locator('.arrival');
    await movie.waitFor({ timeout: 30000 });
    const skip = movie.getByRole('button', { name: /skip/i });
    if (await skip.isVisible()) await skip.click();
    await page.locator('.orbital-map[data-arrival="true"]').waitFor({ timeout: 90000 });
    await qa.checkpoint('replacement-atlas');
    const telemetry = await readTelemetry(page);
    qa.check(
      'no-mutations-before-replacement-reload',
      telemetry.forbiddenCalls.length === 0,
      telemetry.forbiddenCalls
    );
    await page.reload();
    await page.locator('.play .button').first().click({ timeout: 120000 });
    await page.waitForFunction(
      () => {
        const s = window.__GAME_DEBUG__?.getState();
        return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
      },
      null,
      { timeout: 120000 }
    );
    await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
    await page.waitForFunction(
      () =>
        document
          .querySelector('#app')
          .__vue_app__?.config.globalProperties.$pinia._s.get('production')?.ready
    );
    await installTelemetry(page, { allowAtlasTravel: true });
    const resumedMovie = page.locator('.arrival');
    await resumedMovie.waitFor({ timeout: 30000 });
    const resumedSkip = resumedMovie.getByRole('button', { name: /skip/i });
    if (await resumedSkip.isVisible()) await resumedSkip.click();
    await page.locator('.orbital-map[data-arrival="true"]').waitFor({ timeout: 90000 });
    const resumed = await observe(page);
    qa.check(
      'replacement-selection-survives-reload',
      resumed.ship.replacementPending &&
        resumed.items.length === 0 &&
        JSON.stringify(identity(resumed.wrecks.wrecks[0].items)) ===
          JSON.stringify(identity(initial.items)),
      resumed
    );
    await qa.checkpoint('replacement-atlas-reloaded');
    const wreck = page.getByRole('button', { name: /Locate wreck/ });
    await wreck.waitFor({ timeout: 30000 });
    await wreck.click();
    await page.waitForTimeout(1200);
    const accept = page.getByRole('checkbox', { name: /Accept future|Proceed with unverified/ });
    if (await accept.isVisible()) await accept.check();
    const land = page.getByRole('button', { name: 'Land here', exact: true });
    await qa.checkpoint('wreck-landing-choice');
    await land.click({ timeout: 30000 });
    await waitShip(qa, (s) => s.arrivalSeen && !s.cinematic && !s.busy, 120000);
    await qa.walk();
    await qa.checkpoint('replacement-arrived');
    const crater = await craterProfile(page);
    qa.log('crater-profile', crater);
    check(
      'crater-and-achievement',
      Number.isFinite(crater.center) &&
        [crater.east, crater.west, crater.north, crater.south].filter(
          (v) => Number.isFinite(v) && v > crater.center + 1
        ).length >= 3 &&
        crater.achievement?.complete === true,
      crater
    );
    this.crater = crater;
    check(
      'raised-rim',
      ['east', 'west', 'north', 'south'].filter(
        (key) =>
          Number.isFinite(crater[key]) &&
          Number.isFinite(baseline[key]) &&
          crater[key] > baseline[key] + 0.05
      ).length >= 2,
      { baseline, crater }
    );
    for (const view of ['overview', 'orbit', 'ground']) {
      await qa.view(view);
      await qa.checkpoint('crater-' + view);
    }
    await reachWreck(qa);
    let aimed;
    for (const pitch of [0, 0.2, -0.2, 0.4, -0.4]) {
      const s = await observe(page),
        dx = s.box.x - s.foot.x,
        dz = s.box.z - s.foot.z;
      await face(qa, Math.atan2(dx, dz), pitch);
      await page.waitForTimeout(400);
      aimed = await observe(page);
      if (aimed.actions.some((a) => /Recover belongings/.test(a.text) && !a.disabled)) break;
    }
    await qa.checkpoint('wreck-target');
    check(
      'recovery-action',
      aimed.actions.some((a) => /Recover belongings/.test(a.text) && !a.disabled),
      aimed.actions
    );
    await page.keyboard.press('KeyF');
    await page.waitForFunction(
      () => window.__colonyStores().get('inventory').items.length > 0,
      null,
      { timeout: 30000 }
    );
    const recovered = await observe(page);
    qa.log('recovered-pack', recovered);
    await qa.checkpoint('recovered');
    check(
      'recovered-exact-stacks',
      JSON.stringify(identity(recovered.items)) === JSON.stringify(identity(initial.items)),
      recovered
    );
    check(
      'achievement-and-empty-wreck',
      recovered.ship.craterAchievement && recovered.wrecks.wrecks[0].items.length === 0,
      recovered
    );
    this.after = recovered;
  },
  async afterReload(qa) {
    const state = await observe(qa.page);
    const crater = await craterProfile(qa.page);
    await qa.checkpoint('after-reload');
    qa.check(
      'recovery-persisted',
      state.ship.craterAchievement &&
        state.wrecks.wrecks[0].items.length === 0 &&
        JSON.stringify(identity(state.items)) === JSON.stringify(identity(this.startItems)),
      state
    );
    qa.check(
      'crater-persisted',
      ['center', 'east', 'west', 'north', 'south'].every(
        (key) => Number.isFinite(crater[key]) && Math.abs(crater[key] - this.crater[key]) < 0.02
      ),
      { before: this.crater, after: crater }
    );
  },
};
