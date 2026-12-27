// Chromium comparison of the loaded game and the actual workshop input path.
// Provide preview URLs in baseline / candidate order. No existing browser save is used.
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

async function sample(page, url) {
  await page.goto(url);
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned);
  await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
  await page.keyboard.press('KeyT');
  await page.getByText('Robot workshop', { exact: false }).click();
  const back = page.locator('.workshop .views button').filter({ hasText: 'Back' });
  if (await back.count()) await back.click();
  await page.waitForTimeout(2000);
  return page.evaluate(async () => {
    const scene = window.scene,
      engine = scene.getEngine();
    const frame = () => new Promise(requestAnimationFrame);
    const body = scene.meshes.filter((m) => m.skeleton && m.name.startsWith('Terr-A '));
    const stats = (times) => {
      times.sort((a, b) => a - b);
      const p = (f) => +times[Math.floor((times.length - 1) * f)].toFixed(2);
      return { medianMs: p(0.5), p95Ms: p(0.95) };
    };
    async function frames(count, update) {
      const times = [],
        costs = [];
      let last = await frame();
      for (let i = 0; i < count; i++) {
        const t = performance.now();
        update?.(i);
        await Promise.resolve();
        costs.push(performance.now() - t);
        const now = await frame();
        times.push(now - last);
        last = now;
      }
      return { interval: stats(times), edit: stats(costs) };
    }
    const counts = () => ({
      layers: body.length,
      triangles: body.reduce((n, m) => n + m.getTotalIndices() / 3, 0),
      vertices: body.reduce((n, m) => n + m.getTotalVertices(), 0),
      materials: scene.materials.filter((m) => m.name.startsWith('Terr-A ')).length,
      textures: new Set(
        scene.textures
          .filter((t) => t.name.startsWith('Terr-A '))
          .map((t) => t.getInternalTexture())
      ).size,
      geometry: scene.geometries.length,
    });
    const start = counts();
    const steady = await frames(100);
    const sliders = {};
    for (const key of ['width', 'dust']) {
      const input = document.querySelector('#terr-a-' + key);
      const group = input.closest('details.area');
      if (group && !group.open) group.querySelector('summary').click();
      const initial = input.value;
      const set = (value) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      await frame();
      sliders[key] = await frames(50, (i) =>
        set(i % 2 ? Number(input.min) + i : Number(input.max) - i)
      );
      set(initial);
      await frame();
      if (body[0].metadata.frame[key] !== Number(initial)) throw Error('Slider did not settle');
    }
    return {
      size: [engine.getRenderWidth(), engine.getRenderHeight()],
      start,
      steady,
      sliders,
      end: counts(),
    };
  });
}

async function run() {
  const urls = process.argv.slice(2);
  if (!urls.length) throw Error('Supply at least one game URL');
  const browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
      (existsSync('/usr/bin/chromium-browser') ? '/usr/bin/chromium-browser' : undefined),
    args: ['--use-gl=angle', '--use-angle=gl', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  try {
    for (let round = 0; round < Number(process.env.TRIALS || 1); round++) {
      for (const url of round % 2 ? [...urls].reverse() : urls) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 780 } });
        page.on('pageerror', (err) => console.error(err));
        try {
          console.log(JSON.stringify({ url, round, ...(await sample(page, url)) }));
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
}
run().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
