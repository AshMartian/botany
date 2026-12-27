// Capture the game renderer after IK, indexed by actual animation phase.
// Run against a preview with node scripts/audit-terr-a.mjs <url> <output-directory>.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
async function audit() {
  const [url = 'http://127.0.0.1:4173/', out = 'test-results/terr-a'] = process.argv.slice(2);
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
      (existsSync('/usr/bin/chromium-browser') ? '/usr/bin/chromium-browser' : undefined),
    args: ['--use-gl=angle', '--use-angle=gl', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const builds = [
    [
      'Kestrel',
      { width: 86, depth: 88, legs: 92, arms: 84, head: 92, finish: 'Carbon', optics: 'Twin' },
    ],
    ['Pioneer', {}],
    [
      'Atlas',
      { width: 120, depth: 125, legs: 124, arms: 126, boots: 115, hips: 115, finish: 'Hazard' },
    ],
    ['Heavy', { width: 130, arms: 130, legs: 130, hips: 130, boots: 130, depth: 130, head: 130 }],
    ['Mixed', { width: 80, hips: 130, head: 130, arms: 130, legs: 130, boots: 130 }],
  ];
  // Optional earned parts in an isolated browser save. Keep the baseline
  // captures unchanged for comparisons with earlier motion audits.
  const kits = {
    Atlas: { shoulders: 'Bastion', visor: 'Eclipse', core: 'Seismic', wear: 35 },
    Kestrel: { shoulders: 'Sweep', visor: 'Horizon', core: 'Nursery', dust: 25 },
    Mixed: { shoulders: 'Bastion', visor: 'Horizon', core: 'Orbital', dust: 80, wear: 60 },
    Heavy: { shoulders: 'Sweep', visor: 'Eclipse', core: 'Seismic', wear: 100 },
  };
  try {
    for (const [name, overrides] of builds) {
      if (process.env.CHASSIS && !process.env.CHASSIS.split(',').includes(name)) continue;
      const page = await browser.newPage({ viewport: { width: 1080, height: 680 } });
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      if (process.env.TERR_A_KITS)
        await page.addInitScript(() =>
          localStorage.setItem(
            'terraform-colony-v1',
            JSON.stringify({ xp: 40, green: true, dug: true, landed: true })
          )
        );
      await page.goto(url);
      await page.locator('.play .button').first().click();
      await page.waitForFunction(() => window.__GAME_DEBUG__?.getState().isPlayerSpawned);
      await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
      await page.keyboard.press('KeyT');
      await page.locator('summary').filter({ hasText: 'Robot workshop' }).click();
      const kit = process.env.TERR_A_KITS ? kits[name] : {};
      for (const [key, value] of Object.entries({ ...overrides, ...kit })) {
        const control = page.locator('#terr-a-' + key);
        const area = control.locator('xpath=ancestor::details[1]');
        if (!(await area.evaluate((e) => e.open))) await area.locator('summary').click();
        if (typeof value === 'string') await control.selectOption(value);
        else await control.fill(String(value));
      }
      await page.evaluate(() => {
        const s = window.scene,
          root = s.meshes.find((m) => m.name.startsWith('characterRoot_'));
        window.auditAngle = 0;
        s.onBeforeRenderObservable.add(() => {
          const camera = s.activeCamera;
          const target = root.position.clone();
          target.y += 0.85;
          camera.position.copyFrom(target);
          camera.position.x += 2.65 * Math.sin(window.auditAngle);
          camera.position.z += 2.65 * Math.cos(window.auditAngle);
          camera.position.y += 0.1;
          camera.setTarget(target);
          camera.fov = 0.82;
        });
      });
      await page.keyboard.down('KeyC');
      await page.keyboard.down('KeyW');
      await page.waitForFunction(() =>
        window.scene.animationGroups.some(
          (g) => g.name.startsWith('Walk_') && g.isPlaying && g.weight === 1
        )
      );
      for (const [view, angle] of [
        ['front', 0],
        ['side', Math.PI / 2],
      ]) {
        const { images, metrics, frame, seconds } = await page.evaluate(async (angle) => {
          const s = window.scene,
            body = s.getMeshByName('Terr-A chassis'),
            frame = body.metadata.frame;
          const shoe = s.getMeshByName('Terr-A frame'),
            root = s.meshes.find((m) => m.name.startsWith('characterRoot_'));
          const clip = s.animationGroups.find((g) => g.name.startsWith('Walk_') && g.isPlaying);
          const src = s.getEngine().getRenderingCanvas();
          const canvas = document.createElement('canvas');
          canvas.width = 360;
          canvas.height = 520;
          const ctx = canvas.getContext('2d');
          const feet = shoe.skeleton.bones
            .filter((b) => b.name.endsWith('Foot'))
            .map((b) => b.getIndex());
          const joints = shoe.getVerticesData('matricesIndices');
          const soles = Array.from({ length: joints.length / 4 }, (_, i) => i).filter((i) =>
            feet.includes(joints[i * 4])
          );
          const tmp = root.position.clone();
          const images = [],
            metrics = [],
            count = 24;
          const gl = src.getContext('webgl2');
          const pixels = new Uint8Array(src.width * src.height * 4);
          const raw = document.createElement('canvas');
          raw.width = src.width;
          raw.height = src.height;
          const rawCtx = raw.getContext('2d');
          const all = s.meshes.filter((m) => m.name.startsWith('Terr-A ') && m.skeleton);
          const draws = new Set();
          const observers = all.map((m) => m.onAfterRenderObservable.add(() => draws.add(m.name)));
          const start = s.onBeforeRenderObservable.add(() => draws.clear());
          window.auditAngle = angle;
          await new Promise((resolve, reject) => {
            let cycles = 0,
              last = 1;
            const timer = setTimeout(() => reject(Error('Incomplete stride')), 12000);
            const obs = s.onAfterRenderObservable.add(() => {
              const phase = (clip.getCurrentFrame() - clip.from) / (clip.to - clip.from);
              if (phase < last) cycles++;
              last = phase;
              if (cycles < 2) return;
              if (cycles >= 4) {
                s.onAfterRenderObservable.remove(obs);
                clearTimeout(timer);
                s.onBeforeRenderObservable.remove(start);
                all.forEach((m, i) => m.onAfterRenderObservable.remove(observers[i]));
                resolve();
                return;
              }
              const index = Math.round(phase * count) % count;
              const error = Math.min(Math.abs(phase - index / count), 1 - phase);
              if (images[index]?.error <= error) return;
              const scale = src.height / canvas.height;
              gl.readPixels(0, 0, src.width, src.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
              rawCtx.putImageData(
                new ImageData(new Uint8ClampedArray(pixels.buffer), src.width, src.height),
                0,
                0
              );
              ctx.setTransform(1, 0, 0, -1, 0, canvas.height);
              ctx.drawImage(
                raw,
                (src.width - canvas.width * scale) / 2,
                0,
                canvas.width * scale,
                src.height,
                0,
                0,
                canvas.width,
                canvas.height
              );
              images[index] = { error, data: canvas.toDataURL('image/jpeg', 0.94).split(',')[1] };
              const pose = window.__GAME_DEBUG__.getIKAnatomyAudit();
              const vertices = shoe.getPositionData(true),
                matrix = shoe.getWorldMatrix();
              let clearance = Infinity;
              for (const i of soles) {
                tmp.constructor.TransformCoordinatesFromFloatsToRef(
                  vertices[i * 3],
                  vertices[i * 3 + 1],
                  vertices[i * 3 + 2],
                  matrix,
                  tmp
                );
                const floor = window.terrainManager.sampleHeightAtEngine(tmp.x, tmp.z)?.y;
                if (Number.isFinite(floor)) clearance = Math.min(clearance, tmp.y - floor);
              }
              metrics[index] = {
                draws: draws.size,
                phase,
                clearance,
                weight: clip.weight,
                valid: pose.anatomyValid,
                lk: pose.left.kneeForwardOffset,
                rk: pose.right.kneeForwardOffset,
                left: pose.left.kneeAngleDeg,
                right: pose.right.kneeAngleDeg,
              };
            });
          });
          return {
            images,
            metrics,
            frame,
            seconds:
              (clip.to - clip.from) /
              (clip.targetedAnimations[0].animation.framePerSecond * clip.speedRatio),
          };
        }, angle);
        const actual = metrics.filter(Boolean);
        if (
          actual.length < 20 ||
          actual.some((p) => p.weight !== 1 || p.clearance == null || p.draws !== 6)
        )
          throw Error(name + ' invalid stance ' + JSON.stringify(actual));
        console.log(
          name,
          view,
          actual.length,
          'samples, invalid knees',
          actual.filter((p) => !p.valid).length,
          'ground gap (m)',
          Math.min(...actual.map((p) => p.clearance)),
          Math.max(...actual.map((p) => p.clearance))
        );
        await writeFile(
          join(out, name + '-' + view + '.json'),
          JSON.stringify({ frame, seconds, metrics }, null, 2)
        );
        for (const [i, image] of images.entries())
          if (image)
            await writeFile(
              join(out, name + '-' + view + '-' + String(i).padStart(2, '0') + '.jpg'),
              Buffer.from(image.data, 'base64')
            );
      }
      await page.close();
      if (errors.length) throw Error(errors.join('\n'));
    }
  } finally {
    await browser.close();
  }
}
audit().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
