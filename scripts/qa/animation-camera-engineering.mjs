import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer, loadEnv } from 'vite';
import { chromium } from '@playwright/test';
import { temporaryViteCache } from './temporary-cache.mjs';
import { assertQaAdmission } from './host-resources.mjs';
assertQaAdmission();
const options = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([\w-]+)=(.+)$/.exec(a);
    if (!m) throw Error('Expected --key=value');
    return [m[1], m[2]];
  })
);
const root = process.cwd(),
  label = options.label ?? 'animation-camera-engineering-01';
if (!/^[\w-]+$/.test(label)) throw Error('Simple unique label required');
const out = path.resolve('playtest-results', label);
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.mkdir(out);
const report = {
  mode: 'standalone-render-engineering',
  label,
  started: new Date().toISOString(),
  result: 'running',
  claims:
    'Real shipped rig clip/overlay seeks and scoped camera leases; no colony, natural-drop, physical-device or resource-output claim',
  checks: [],
  errors: [],
  profiles: [],
  source: {
    dirty: execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    hashes: {},
  },
};
const sourceFiles = new Set([
  ...execFileSync('git', ['diff', '--name-only'], { encoding: 'utf8' }).trim().split('\n'),
  ...execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .trim()
    .split('\n'),
  'scripts/qa/animation-camera-engineering.mjs',
  'scripts/qa/animation-camera-engineering-browser.mjs',
  'scripts/qa/scenarios/animation-camera.mjs',
  'src/models/common/character/HeadPose.ts',
  'src/models/playerSelf/AnimationCamera.ts',
  'src/models/playerSelf/WorkCamera.ts',
  'src/tests/character/HeadPose.spec.ts',
  'src/tests/input/AnimationCamera.spec.ts',
  'public/resources/graphics/characters/SpaceGirl.glb',
]);
for (const file of await fs.readdir(path.join(root, 'src/models/common/character'), {
  recursive: true,
}))
  if (file.endsWith('.ts')) sourceFiles.add('src/models/common/character/' + file);
for (const file of [
  'src/models/playerSelf/Camera.ts',
  'src/services/CrosshairService.ts',
  'src/services/TapNavigation.ts',
])
  sourceFiles.add(file);
for (const file of sourceFiles)
  if (file) {
    const stat = await fs.stat(file);
    if (stat.isFile())
      report.source.hashes[file] = createHash('sha256')
        .update(await fs.readFile(file))
        .digest('hex');
  }
const check = (name, passed, observed) => {
  report.checks.push({ name, passed, observed });
  if (!passed) throw Error(name + ': ' + JSON.stringify(observed));
};
const quaternionAngle = (a, b) =>
  2 * Math.acos(Math.max(0, Math.min(1, Math.abs(a.reduce((n, v, i) => n + v * b[i], 0)))));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
let server, browser;
try {
  server = await createServer({
    root,
    logLevel: 'warn',
    cacheDir: temporaryViteCache(),
    plugins: [
      {
        name: 'animation-camera-engineering-shell',
        configResolved(c) {
          c.server.watch = null;
        },
        configureServer(s) {
          s.middlewares.use((req, res, next) => {
            if (!req.url?.startsWith('/__animation-camera-engineering')) return next();
            res.setHeader('Content-Type', 'text/html');
            res.end(
              '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{width:100%;height:100%;display:block}label{position:absolute;top:8px;left:8px;color:white;background:#102331;padding:6px;font:12px sans-serif}</style><canvas id="canvas"></canvas><label>Engineering pose fixture · no gameplay claim</label><script type="module" src="/scripts/qa/animation-camera-engineering-browser.mjs"></script>'
            );
          });
        },
      },
    ],
    define: {
      'import.meta.env.VUE_APP_RESOURCES_PATH': JSON.stringify(
        loadEnv('development', root, 'VUE_APP_').VUE_APP_RESOURCES_PATH || '/resources/'
      ),
    },
    optimizeDeps: { entries: [path.join(root, 'index.html')] },
    server: {
      host: '127.0.0.1',
      port: Number(options.port ?? 4249),
      strictPort: true,
      watch: null,
    },
  });
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
    headless: true,
    args: [
      '--no-sandbox',
      '--use-gl=angle',
      options.renderer === 'software' ? '--use-angle=swiftshader-webgl' : '--use-angle=gl-egl',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
    ],
  });
  for (const [profile, viewport, touch] of [
    ['desktop', { width: 1280, height: 800 }, false],
    ['touch', { width: 390, height: 844 }, true],
  ]) {
    const dir = path.join(out, profile);
    await fs.mkdir(dir);
    const context = await browser.newContext({
      viewport,
      hasTouch: touch,
      isMobile: touch,
      recordVideo: { dir: path.join(dir, 'video') },
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => report.errors.push(profile + ': ' + e.message));
    await page.goto(
      'http://127.0.0.1:' + Number(options.port ?? 4249) + '/__animation-camera-engineering'
    );
    await page.waitForFunction(() => !!window.createAnimationCameraFixture);
    await page.evaluate((touch) => window.createAnimationCameraFixture(touch), touch);
    const clips = await page.evaluate(() => window.animationCameraFixture.clips),
      samples = [];
    check(profile + '-all-nine-shipped-clips', clips.length === 9, clips);
    const shot = async (name, s) => {
      samples.push({ name, ...s });
      await fs.writeFile(path.join(dir, name + '.json'), JSON.stringify(s, null, 2));
      await page.screenshot({ path: path.join(dir, name + '.png') });
    };
    const tracked = (name, s) => {
      check(profile + '-' + name + '-current-frame', s.valid && s.poseFrame === s.frame, {
        frame: s.frame,
        poseFrame: s.poseFrame,
      });
      check(
        profile + '-' + name + '-scene-matrices',
        s.viewError < 1e-5 && s.projectionError < 1e-5 && s.transformError < 1e-5,
        { view: s.viewError, projection: s.projectionError, transform: s.transformError }
      );
      check(
        profile + '-' + name + '-input-policy',
        s.animationCameraInputBlocked === s.director.blocksActions,
        { inputBlocked: s.animationCameraInputBlocked, director: s.director }
      );
      if (s.director.pose && s.director.pose.weight > 0) {
        check(
          profile + '-' + name + '-shot-blend',
          s.cameraQuaternion.every(Number.isFinite) &&
            Math.abs(Math.hypot(...s.cameraQuaternion) - 1) < 1e-5 &&
            (s.expectedShotQuaternion
              ? quaternionAngle(s.cameraQuaternion, s.expectedShotQuaternion) < 0.003
              : s.mode === 'third-person' && s.director.pose.weight < 0.999999) &&
            (!s.expectedShotPosition || distance(s.camera, s.expectedShotPosition) < 0.004),
          {
            camera: s.camera,
            expectedPosition: s.expectedShotPosition,
            rotation: s.cameraQuaternion,
            expectedRotation: s.expectedShotQuaternion,
            partialTPSmoothingNotReconstructed:
              s.mode === 'third-person' && !s.expectedShotQuaternion,
          }
        );
      }
      if (s.mode === 'first-person' && !s.animationCameraActive) {
        const dot = (a, b) => Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z));
        check(
          profile + '-' + name + '-eye-follow',
          distance(s.eye, s.camera) < 0.004 && distance(s.publishedEye, s.camera) < 0.004,
          { eye: s.eye, camera: s.camera, published: s.publishedEye }
        );
        check(
          profile + '-' + name + '-head-rotation',
          Math.acos(dot(s.forward, s.expectedForward)) < 0.003 &&
            Math.acos(dot(s.up, s.expectedUp)) < 0.003,
          {
            forward: s.forward,
            expectedForward: s.expectedForward,
            up: s.up,
            expectedUp: s.expectedUp,
          }
        );
      }
    };
    const parity = await page.evaluate(() => window.animationCameraFixture.productionParity());
    await shot('production-neutral-upright', parity);
    check(
      profile + '-production-neutral-upright',
      parity.head.y > parity.floorY + 1 &&
        parity.head.y < parity.floorY + 2.2 &&
        parity.eye.y > parity.floorY + 1.1 &&
        parity.eye.y < parity.floorY + 2.2 &&
        parity.skeletalHeight > 1.3 &&
        parity.skeletalHeight < 2.2 &&
        parity.headUp.y > 0.85 &&
        parity.visibleShells.length >= 2,
      parity
    );
    tracked('production-neutral-upright', parity);
    for (const [index, clip] of clips.entries())
      for (const phase of [0.1, 0.5, 0.9])
        for (const mode of ['first-person', 'third-person']) {
          const name =
            'clip-' + index + '-' + clip.replace(/[^\w-]/g, '-') + '-' + phase + '-' + mode;
          const s = await page.evaluate((v) => window.animationCameraFixture.sample(v), {
            clip,
            phase,
            mode,
          });
          tracked(name, s);
          await shot(name, s);
        }
    const eyes = [];
    for (const phase of [0, 0.5, 1]) {
      const s = await page.evaluate((p) => window.animationCameraFixture.eyeSample(p), phase);
      tracked('eye-anchor-' + phase, s);
      eyes.push(s);
      await shot('eye-anchor-' + phase, s);
    }
    check(
      profile + '-eye-track-independent-of-head',
      distance(eyes[0].head, eyes[2].head) < 1e-5 &&
        quaternionAngle(eyes[0].headRotation, eyes[2].headRotation) < 1e-4 &&
        quaternionAngle(eyes[0].cameraQuaternion, eyes[2].cameraQuaternion) > 0.03 &&
        distance(eyes[0].eye, eyes[2].eye) > 0.01 &&
        distance(eyes[0].camera, eyes[2].camera) > 0.01,
      { before: eyes[0], after: eyes[2] }
    );
    await page.evaluate(() => window.animationCameraFixture.resetEye());
    for (const pitch of [-Math.PI / 2, Math.PI / 2]) {
      const s = await page.evaluate(
        (pitch) => window.animationCameraFixture.sample({ pitch }),
        pitch
      );
      tracked('pole-' + pitch, s);
      await shot('pole-' + pitch, s);
    }
    for (const kind of ['Collect', 'Scoop', 'Pick', 'Dig', 'Raise', 'Flatten', 'Smooth']) {
      for (const mode of ['first-person', 'third-person']) {
        const name = 'action-' + kind + '-' + mode;
        const pending = page.evaluate((input) => window.animationCameraFixture.stroke(input), {
          kind,
          mode,
        });
        await page.waitForFunction(
          () => window.animationCameraFixture.read().motion?.load > 0.85,
          null,
          { timeout: 1800 }
        );
        await shot(
          name + '-active',
          await page.evaluate(() => window.animationCameraFixture.read())
        );
        await page.waitForFunction(
          () => window.animationCameraFixture.read().motion?.contactDue,
          null,
          { timeout: 1800 }
        );
        await shot(
          name + '-contact',
          await page.evaluate(() => window.animationCameraFixture.read())
        );
        const result = await pending;
        check(
          profile + '-' + name + '-rendered-contact',
          result.result && result.frames.some((s) => s.motion?.contactDue),
          {
            result: result.result,
            frames: result.frames.length,
            contactFrames: result.frames.filter((s) => s.motion?.contactDue).length,
            initialTarget: result.before.target,
            contactTargets: result.frames.filter((s) => s.motion?.contactDue).map((s) => s.target),
          }
        );
        check(
          profile + '-' + name + '-clean-return',
          !result.after.motion &&
            !result.after.director.active &&
            !result.after.director.pending &&
            result.after.mode === mode,
          { motion: result.after.motion, director: result.after.director, mode: result.after.mode }
        );
        if (['Collect', 'Scoop'].includes(kind)) {
          const work = result.frames.filter(
            (s) => s.director.owner === 'hand-work' && s.director.active
          );
          check(
            profile + '-' + name + '-work-ownership',
            mode === 'first-person'
              ? work.length >= 3 && work.every((s) => !s.animationCameraInputBlocked)
              : work.length === 0,
            { mode, workFrames: work.length }
          );
        }
        for (const s of result.frames) tracked(kind + '-' + mode, s);
        await fs.writeFile(path.join(dir, name + '-frames.json'), JSON.stringify(result, null, 2));
        await shot(name + '-recovered', result.after);
        await page.evaluate(() => window.animationCameraFixture.clearTarget());
      }
    }
    for (const mode of ['first-person', 'third-person']) {
      const rolling = page.evaluate((mode) => window.animationCameraFixture.playRoll(mode), mode);
      for (let i = 0; i < 4; i++) {
        await page.waitForTimeout(170);
        await shot(
          'roll-continuous-' + mode + '-' + i,
          await page.evaluate(() => window.animationCameraFixture.read())
        );
      }
      const playback = await rolling;
      await fs.writeFile(
        path.join(dir, 'roll-continuous-' + mode + '-frames.json'),
        JSON.stringify(playback, null, 2)
      );
      const rollFrames = playback.frames.filter(
        (s) => s.director.owner === 'engineering-roll-seek' && s.director.active
      );
      check(
        profile + '-continuous-roll-' + mode + '-completes',
        rollFrames.length >= 15 &&
          rollFrames.some((s) => s.state.roll < 0.15) &&
          rollFrames.some((s) => s.state.roll > 0.9) &&
          rollFrames.every((s) => s.mode === mode && s.animationCameraInputBlocked) &&
          !playback.after.director.active &&
          !playback.after.director.pending &&
          playback.after.mode === mode,
        {
          durationMs: playback.durationMs,
          renderedFrames: playback.frames.length,
          ownedFrames: rollFrames.length,
          minPhase: Math.min(...rollFrames.map((s) => s.state.roll)),
          maxPhase: Math.max(...rollFrames.map((s) => s.state.roll)),
          after: playback.after,
          maxPositionStepM: Math.max(
            0,
            ...playback.frames.slice(1).map((s, i) => distance(s.camera, playback.frames[i].camera))
          ),
          maxRotationStepRad: Math.max(
            0,
            ...playback.frames
              .slice(1)
              .map((s, i) =>
                s.cameraQuaternion && playback.frames[i].cameraQuaternion
                  ? quaternionAngle(s.cameraQuaternion, playback.frames[i].cameraQuaternion)
                  : 0
              )
          ),
        }
      );
      for (const s of playback.frames) tracked('continuous-roll-' + mode, s);
      tracked('continuous-roll-' + mode + '-return', playback.after);
    }
    await page.evaluate(async () => {
      await window.animationCameraFixture.sample({ mode: 'first-person' });
      await window.animationCameraFixture.startRoll();
    });
    for (const phase of [0.05, 0.2, 0.45, 0.7, 0.95]) {
      const s = await page.evaluate(
        (roll) => window.animationCameraFixture.sample({ clip: 'JumpFinish', phase: 0.5, roll }),
        phase
      );
      await shot('roll-override-' + phase, s);
      check(profile + '-roll-' + phase + '-preference', s.mode === 'first-person', s.mode);
      if (phase > 0.15 && phase < 0.8)
        check(
          profile + '-roll-' + phase + '-outside-eye',
          s.director.active && distance(s.camera, s.eye) > 0.3,
          { director: s.director, distance: distance(s.camera, s.eye) }
        );
    }
    const menu = await page.evaluate(async () => {
      await window.animationCameraFixture.sample({ clip: 'JumpFinish', roll: 0.5 });
      return window.animationCameraFixture.menu(true);
    });
    check(profile + '-menu-keeps-bounded-shot', menu.director.pending > 0, menu.director);
    await shot('roll-with-menu-policy', menu);
    await page.evaluate(() => window.animationCameraFixture.menu(false));
    const returned = await page.evaluate(() => window.animationCameraFixture.releaseRoll());
    tracked('roll-return', returned);
    check(
      profile + '-roll-release-clears-owner',
      !returned.director.active && !returned.director.pending,
      returned.director
    );
    await shot('roll-return', returned);
    await page.evaluate(async () => {
      await window.animationCameraFixture.startRoll();
      await window.animationCameraFixture.sample({ clip: 'JumpFinish', roll: 0.5 });
    });
    const handoff = await page.evaluate(() => window.animationCameraFixture.foreign());
    check(
      profile + '-foreign-handoff-does-not-revive',
      !handoff.during.director.pending &&
        !handoff.after.director.pending &&
        !handoff.after.director.active,
      handoff
    );
    tracked('foreign-return', handoff.after);
    const expired = await page.evaluate(() => window.animationCameraFixture.expiry());
    check(
      profile + '-expired-shot-clears',
      !expired.director.active && !expired.director.pending,
      expired.director
    );
    tracked('expiry-return', expired);
    const frames = await page.evaluate(() => window.animationCameraFixture.frames);
    await fs.writeFile(path.join(dir, 'rendered-frames.json'), JSON.stringify(frames, null, 2));
    const disposed = await page.evaluate(() => window.animationCameraFixture.dispose());
    check(
      profile + '-dispose-clears-binding',
      disposed.headPoseRemoved && !disposed.director.pending,
      disposed
    );
    report.profiles.push({
      profile,
      viewport,
      clips,
      samples: samples.length,
      renderedFrames: frames.length,
    });
    await context.close();
  }
  check('no-page-errors', report.errors.length === 0, report.errors);
  report.result = 'pass';
} catch (error) {
  report.result = 'fail';
  report.errors.push(String(error?.stack ?? error));
  process.exitCode = 1;
  for (const [index, page] of (browser?.contexts().flatMap((c) => c.pages()) ?? []).entries()) {
    try {
      await page.screenshot({ path: path.join(out, 'failure-' + index + '.png') });
      const observed = await page.evaluate(() => ({
        current: window.animationCameraFixture?.read(),
        frames: window.animationCameraFixture?.frames,
      }));
      await fs.writeFile(path.join(out, 'failure-' + index + '.json'), JSON.stringify(observed));
    } catch (e) {
      report.errors.push('failure evidence: ' + e);
    }
  }
} finally {
  try {
    await browser?.close();
  } catch (error) {
    report.errors.push('browser cleanup: ' + error);
  }
  try {
    await server?.close();
  } catch (error) {
    report.errors.push('server cleanup: ' + error);
  }
  if (report.errors.length) {
    report.result = 'fail';
    process.exitCode = 1;
  }
  report.finished = new Date().toISOString();
  await fs.writeFile(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify({
      result: report.result,
      checks: report.checks.length,
      out,
      errors: report.errors,
    })
  );
}
