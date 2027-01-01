import sharp from 'sharp';
import { observe } from './pioneer-crash-recovery.mjs';

async function obstruction(page) {
  const screenshot = await page.screenshot();
  const metadata = await sharp(screenshot).metadata();
  const crop = {
    left: Math.floor(metadata.width * 0.25),
    top: Math.floor(metadata.height * 0.25),
    width: Math.floor(metadata.width * 0.5),
    height: Math.floor(metadata.height * 0.5),
  };
  const { data, info } = await sharp(screenshot)
    .extract(crop)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let obscured = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (r < 65 && g < 65 && b < 65 && Math.abs(r - g) < 16 && Math.abs(g - b) < 16) obscured++;
  }
  return { neutralDarkFraction: obscured / (info.width * info.height), crop };
}

export default {
  mode: 'fixture',
  timeout: 300000,
  hypothesis:
    'Reloading the retained recovered-wreck save keeps the player view clear enough to see Mars and allows the robot to walk away from the wreck.',
  async run(qa) {
    qa.note(
      'Exact retained post-recovery checkpoint. No new grants, state changes, or artificial clocks. A dark-pixel measurement detects the previously observed nearly full-screen neutral-grey hull, and screenshots require visual review.'
    );
    await qa.walk();
    await qa.page.waitForTimeout(1200);
    const before = await observe(qa.page),
      initial = await obstruction(qa.page);
    await qa.checkpoint('initial-reload-view');
    await qa.holdKey('KeyS', 1500);
    await qa.page.waitForTimeout(700);
    const after = await observe(qa.page),
      moved = await obstruction(qa.page);
    await qa.checkpoint('walked-clear');
    const distance = Math.hypot(after.foot.x - before.foot.x, after.foot.z - before.foot.z);
    qa.check('clear-initial-view', initial.neutralDarkFraction < 0.35, { initial, before });
    // After walking the wreck may legitimately occupy part of the view; the
    // screenshot review still has to confirm both robot and terrain are visible.
    qa.check('can-walk-clear', distance > 0.5 && moved.neutralDarkFraction < 0.65, {
      distance,
      moved,
      before,
      after,
    });
  },
  async afterReload(qa) {
    await qa.walk();
    await qa.page.waitForTimeout(1000);
    const view = await obstruction(qa.page);
    await qa.checkpoint('second-reload-view');
    qa.check('second-reload-view-clear', view.neutralDarkFraction < 0.65, view);
  },
};
