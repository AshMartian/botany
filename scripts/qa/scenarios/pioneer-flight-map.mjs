import { readFile, readdir } from 'node:fs/promises';
import { observe, sample, plan, close, choose, byName } from './pioneer-flight-orbit.mjs';
// Read rendered pixels in the middle of the fitted orbit, outside both marker
// clusters. Scene mesh counts alone cannot detect an absent rendered line.
async function visibleTrajectories(qa, name, rect) {
  const frames = [];
  const preview = (await readdir(qa.out)).find((file) =>
    file.endsWith('-' + name + '-preview.png')
  );
  for (let i = 0; i <= 5; i++) {
    if (i) await qa.page.waitForTimeout(380);
    const file = i ? name + '-paths-' + i + '.png' : preview;
    const png = i
      ? await qa.page.screenshot({ path: qa.out + '/' + file })
      : await readFile(qa.out + '/' + file);
    const counts = await qa.page.evaluate(
      async ({ rect, png }) => {
        const bitmap = await createImageBitmap(
          new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], { type: 'image/png' })
        );
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = ctx.getImageData(
          rect.x + 0.31 * rect.width,
          rect.y + 0.02 * rect.height,
          0.38 * rect.width,
          0.96 * rect.height
        ).data;
        let cyan = 0,
          amber = 0;
        for (let j = 0; j < pixels.length; j += 4) {
          const r = pixels[j],
            g = pixels[j + 1],
            b = pixels[j + 2];
          if (g > 100 && b > 100 && g - r > 24 && Math.abs(g - b) < 30) cyan++;
          if (r > 110 && r - g > 12 && g - b > 34 && r - g < g - b) amber++;
        }
        return { cyan, amber };
      },
      { rect, png: png.toString('base64') }
    );
    frames.push({ file, ...counts });
  }
  return frames;
}

export default function scenario({ variant } = {}) {
  let start;
  const paths = [];
  return {
    mode: 'fixture',
    touch: variant === 'touch',
    hypothesis:
      'The retained orbit opens with both apsides and the entire flight line visible. Fit trajectory recentres the orbit. The piloted globe clears the landmark layer and keeps both the cyan and amber tracks visible. Close restores steering with no fuel spent.',
    async run(qa) {
      const { check, page, activate } = qa;
      start = await sample(qa, 'resumed');
      check('coasting', qa.resumed && start.pe > 6000 && start.f.throttle === 0, start);
      for (const name of qa.touch ? ['landscape', 'portrait'] : ['desktop']) {
        if (name === 'portrait') {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(800);
          await sample(qa, 'portrait-hud');
        }
        const p = await plan(qa, name + '-auto-fit');
        const canvas = page.locator('.planet-canvas.is-active:visible');
        const r = await canvas.boundingBox();
        await qa.drag(r.x + r.width * 0.3, r.y + r.height * 0.55, r.width * 0.37, 0);
        await page.waitForTimeout(1100);
        await sample(qa, name + '-dragged');
        await activate(byName(page, 'Fit trajectory'));
        await page.waitForTimeout(1200);
        await sample(qa, name + '-fitted');
        await choose(qa, /Deorbit/);
        await page.waitForTimeout(1300);
        const preview = await sample(qa, name + '-preview');
        check(
          name + '-preview-only',
          Math.abs(preview.fuel - start.fuel) < 1e-6 && preview.mode === 'manual' && p.pe > 6000,
          preview
        );
        const labels = await page.locator('.atlas-landmarks').allTextContents();
        check(
          name + '-unobstructed-flight-layer',
          labels.length === 0 &&
            ['ship', 'apoapsis', 'periapsis'].every((id) =>
              preview.overlays?.some(([mesh]) => mesh === 'pioneer-flight-' + id)
            ),
          { labels, overlays: preview.overlays }
        );
        const frames = await visibleTrajectories(qa, name, r);
        paths.push(...frames);
        qa.log('atlas-composition', { name, labels, overlays: preview.overlays, frames });
        await close(qa);
        await page.waitForTimeout(500);
        let active;
        if (qa.touch) {
          const b = await page.locator('.flight-attitude-stick').boundingBox();
          const session = await page.context().newCDPSession(page);
          const contact = (offset) => ({
            id: 1,
            x: b.x + b.width * (0.5 + offset),
            y: b.y + b.height / 2,
          });
          const send = (type, touchPoints) =>
            session.send('Input.dispatchTouchEvent', { type, touchPoints });
          try {
            await send('touchStart', [contact(0)]);
            await send('touchMove', [contact(0.33)]);
            await page.waitForTimeout(400);
            active = await observe(page);
          } finally {
            await send('touchEnd', []);
            await session.detach();
          }
        } else {
          await page.keyboard.down('KeyD');
          try {
            await page.waitForTimeout(400);
            active = await observe(page);
          } finally {
            await page.keyboard.up('KeyD');
          }
        }
        await page.waitForTimeout(1300);
        const released = await sample(qa, name + '-return');
        check(
          name + '-return-to-flight',
          active.f.angularVelocity.y > 0.05 &&
            Math.abs(released.f.angularVelocity.y) < 0.02 &&
            released.f.throttle === 0 &&
            Math.abs(released.fuel - start.fuel) < 1e-6,
          { active, released }
        );
      }
    },
    async afterReload(qa) {
      const p = await sample(qa, 'verified');
      qa.check(
        'persisted',
        p.pe > 6000 && Math.abs(start.fuel - p.fuel) < 1e-6 && p.f.throttle === 0,
        p
      );
      qa.check(
        'continuous-visible-traces',
        paths.length > 0 && paths.every((f) => f.cyan >= 50 && f.amber >= 15),
        paths
      );
    },
  };
}
