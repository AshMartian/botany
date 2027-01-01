import path from 'node:path';
import salvage from './pioneer-crash-salvage.mjs';
import { observe, reachWreck } from './pioneer-crash-recovery.mjs';

async function effects(page) {
  return page.evaluate(() => {
    const scene = window.scene;
    const system = (name) => {
      const particles = scene.particleSystems.find((p) => p.name === name);
      return particles ? { active: particles.getActiveCount(), started: particles.isStarted() } : null;
    };
    const fragments = scene.meshes.filter((m) => m.name === 'pioneer-wreck-fragment' && m.isEnabled());
    return {
      smoke: system('Pioneer wreck smoke'),
      sparks: system('Pioneer wreck sparks'),
      fragments: fragments.length,
      charredFragments: fragments.filter((m) => m.material?.name === 'pioneer-wreck-char').length,
    };
  });
}

export default {
  mode: 'fixture',
  timeout: 480000,
  hypothesis:
    'At the retained natural-terrain crash site, the robot can see a damaged wreck with moving smoke and intermittent sparks, recover the original stacks and reload without losing the wreck or inventory.',
  async run(qa) {
    qa.note('Exact continuation of a player-input crash fixture at 16.875° N, 106.875° W. Earlier setup granted three iron; no new location, goods, clocks or simulation mutations in this run. Hardware renderer is not a physical-device test.');
    const initial = await observe(qa.page);
    qa.check('retained-unrecovered-wreck', qa.resumed && initial.items.length === 0 && initial.wrecks?.wrecks[0]?.items.length > 0, initial);
    await qa.walk();
    await reachWreck(qa);
    for (const view of ['overview', 'orbit', 'ground']) {
      await qa.view(view);
      await qa.checkpoint('effects-' + view);
    }
    // Real elapsed time and read-only observations; effects are not triggered by the test.
    const samples = [];
    let sparkImage = false;
    const end = Date.now() + 10000;
    while (Date.now() < end) {
      const value = await effects(qa.page);
      samples.push({ t: Date.now(), ...value });
      if (!sparkImage && value.sparks?.active > 0) {
        await qa.page.screenshot({ path: path.join(qa.out, 'spark-probe.png') });
        sparkImage = true;
      }
      await qa.page.waitForTimeout(100);
    }
    qa.log('wreck-effects', { samples, sparkImage });
    await qa.checkpoint('effects-live');
    qa.check('visible-damage', samples.some((s) => s.fragments >= 5 && s.charredFragments >= 2), samples.at(-1));
    qa.check('smoke-active', samples.some((s) => s.smoke?.started && s.smoke.active > 0), samples);
    qa.check('sparks-active', samples.some((s) => s.sparks?.started && s.sparks.active > 0), samples);
    await salvage.run(qa);
    const recovered = await observe(qa.page);
    await qa.page.keyboard.press('KeyF');
    await qa.page.waitForTimeout(800);
    const retried = await observe(qa.page);
    await qa.checkpoint('empty-wreck-retry');
    qa.check(
      'empty-wreck-cannot-duplicate',
      JSON.stringify(retried.items) === JSON.stringify(recovered.items) &&
        retried.wrecks?.wrecks[0]?.items.length === 0,
      { before: recovered.items, after: retried.items }
    );
  },
  async afterReload(qa, before, after) {
    await salvage.afterReload(qa, before, after);
    await qa.page.waitForTimeout(1500);
    const visual = await effects(qa.page);
    await qa.checkpoint('effects-after-reload');
    qa.check('damage-after-reload', visual.fragments >= 5 && visual.smoke?.started, visual);
  },
};
