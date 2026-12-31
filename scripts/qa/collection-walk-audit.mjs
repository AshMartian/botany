import { chromium } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../bench/browser.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
const out = process.env.COLLECTION_AUDIT_OUTPUT || '/tmp/collection-walk-audit';
mkdirSync(out, { recursive: true });
const url = process.env.COLLECTION_AUDIT_URL || 'https://ashbox.tailb01c12.ts.net:4175';
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=gl-egl'],
});
const results = [];
try {
  for (const slope of process.env.COLLECTION_AUDIT_SLOPE
    ? [process.env.COLLECTION_AUDIT_SLOPE]
    : ['flat', 'along', 'across']) {
    let videoStart = Date.now();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      ...(process.env.COLLECTION_AUDIT_LIGHT
        ? { recordVideo: { dir: out + '/video', size: { width: 1280, height: 800 } } }
        : {}),
    });
    await installBenchmarkNetwork(context, { url, assets: await fixtureAssets() });
    const raw = Buffer.alloc(128 * 128 * 2);
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 128; x++)
        raw.writeUInt16LE(
          Math.round(
            32768 +
              (slope === 'flat'
                ? 0
                : process.env.COLLECTION_AUDIT_RAMP === 'linear'
                  ? ((((Number(process.env.COLLECTION_AUDIT_GRADE || 0.2) * 128) / 127) * 65535) /
                      512) *
                    ((slope === 'along' ? y : x) - 64)
                  : 521 * Math.sin((2 * Math.PI * (slope === 'along' ? y : x)) / 127))
          ),
          (y * 128 + x) * 2
        );
    await context.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
      r.fulfill({ body: raw, contentType: 'application/octet-stream' })
    );
    const page = await context.newPage();
    videoStart = Date.now();
    const response = await context.request.get(url + '/build-info.json');
    const build = await response.json().catch(() => ({ sourcePreview: url }));
    page.setDefaultTimeout(90000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url + '/?quality=balanced');
    await page.locator('.play .button').first().click();
    await page.waitForFunction(() => {
      const w = window,
        s = w.__GAME_DEBUG__?.getState(),
        p = s?.playerPosition,
        g = p && w.terrainManager?.sampleHeightAtEngine(p.x, p.z);
      return s?.isPlayerSpawned && !s.isWorldLoading && g && Math.abs(p.y - g.y - 0.89) < 0.2;
    });
    await page.locator('#loading_overlay').waitFor({ state: 'hidden' });
    await page.evaluate((light) => {
      const w = window,
        stores = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s,
        inv = stores.get('inventory');
      w.audit = { stores, inv, frames: [], captures: {}, active: false, light: !!light };
    }, !!process.env.COLLECTION_AUDIT_LIGHT);
    for (const [width, hips, arms, attachment] of [
      [80, 130, 80, 'Bare'],
      [100, 100, 100, 'Clamp'],
      [130, 80, 130, 'Auger'],
    ].filter(
      ([width]) =>
        !process.env.COLLECTION_AUDIT_WIDTH || width === Number(process.env.COLLECTION_AUDIT_WIDTH)
    )) {
      await page.evaluate(
        (v) => {
          const q = window.audit;
          Object.assign(q.stores.get('colony').data, v);
        },
        { width, hips, arms, left: attachment, right: attachment }
      );
      await page.waitForTimeout(700);
      for (const kind of process.env.COLLECTION_AUDIT_KIND
        ? [process.env.COLLECTION_AUDIT_KIND]
        : ['scoop', 'ore']) {
        let point = null;
        for (let i = 0; i < 33; i++) {
          await page.evaluate(
            (p) => {
              window.camera.meshHead.rotation.x = p;
              window.camera.meshHead.rotation.y = 0;
            },
            0.7 + i * 0.025
          );
          await page.waitForTimeout(75);
          point = await page.evaluate((kind) => {
            const w = window,
              q = w.audit,
              p = w.__GAME_DEBUG__.getState().playerPosition,
              h = w.terrainManager.raycastTerrainFast(w.camera.babylonCamera.getForwardRay(12), 12);
            if (!h?.point) return null;
            const d = Math.hypot(h.point.x - p.x, h.point.z - p.z),
              actions = q.stores.get('player').interactions;
            return d >= 0.45 &&
              d <= 0.69 &&
              (kind !== 'scoop' ||
                actions.some((a) => /^Collect Regolith/.test(a.text) && !a.disabled))
              ? { x: h.point.x, y: h.point.y, z: h.point.z }
              : null;
          }, kind);
          if (point) break;
        }
        if (!point) {
          results.push({
            slope,
            width,
            hips,
            arms,
            attachment,
            kind,
            error: 'No physically offered hand target',
          });
          continue;
        }
        const before = await page.evaluate(
          ({ point, kind }) => {
            const w = window,
              q = w.audit,
              V = w.camera.babylonCamera.position.constructor;
            q.kind = kind;
            q.frames = [];
            q.captures = {};
            q.active = true;
            q.walking = false;
            q.start = performance.now();
            q.item = kind === 'ore' ? 'iron' : 'regolith';
            if (kind === 'ore') {
              const mesh = w.scene.meshes.find(
                (m) => m.metadata?.isLoose && m.metadata.resourceType === 'iron' && !m.isDisposed()
              );
              if (!mesh) throw Error('No natural loose iron fixture');
              mesh.physicsImpostor?.dispose();
              mesh.position.set(point.x, point.y, point.z);
              mesh.computeWorldMatrix(true);
              mesh.refreshBoundingInfo();
              mesh.position.y += point.y - mesh.getBoundingInfo().boundingBox.minimumWorld.y;
              mesh.computeWorldMatrix(true);
              q.mesh = mesh;
            }
            q.root = w.scene.getMeshByName('characterRoot_' + q.inv.currentPlayerId);
            q.foot = w.scene.getMeshByName('playerFoot_' + q.inv.currentPlayerId);
            q.skeleton = q.root.getChildMeshes().find((m) => m.skeleton)?.skeleton;
            const bones = q.skeleton.bones
              .filter((b) => b.getIndex() >= 0)
              .sort((a, b) => a.getIndex() - b.getIndex());
            q.bones = bones;
            q.vertices = q.root
              .getChildMeshes()
              .filter((m) => m.isVisible && m.isEnabled() && m.skeleton === q.skeleton)
              .flatMap((m) => {
                const p = m.getVerticesData('position'),
                  j = m.getVerticesData('matricesIndices');
                if (!p || !j) return [];
                const a = [];
                for (let i = 0; i < p.length / 3; i += 2)
                  if (bones[j[i * 4]]?.name.includes('Hand'))
                    a.push({ p: V.FromArray(p, i * 3), j: j[i * 4], mesh: m.name });
                return a;
              });
            const sample = () => {
              const motion = w.__GAME_DEBUG__.getActionMotion(),
                f = {
                  ms: performance.now() - q.start,
                  motion,
                  quantity: q.inv.getItemById(q.item)?.quantity ?? 0,
                  root: q.root.position.asArray(),
                  foot: q.foot.position.asArray(),
                  yaw: q.foot.rotation.y,
                };
              if (
                !q.light &&
                motion &&
                (motion.contactDue || motion.load > 0.5) &&
                q.frames.length % 3 === 0
              ) {
                const skins = q.bones.map((b) =>
                  b
                    .getAbsoluteInverseBindMatrix()
                    .multiply(b.getTransformNode().computeWorldMatrix(true))
                );
                const candidates = q.vertices
                  .map((v) => {
                    const p = V.TransformCoordinates(v.p, skins[v.j]);
                    return {
                      p,
                      rough: p.y - (w.terrainManager.sampleHeightAtEngine(p.x, p.z)?.y ?? -1e9),
                    };
                  })
                  .sort((a, b) => a.rough - b.rough)
                  .slice(0, 12);
                const R = w.camera.babylonCamera.getForwardRay().constructor;
                f.clearance = Math.min(
                  ...candidates.map(({ p }) => {
                    const hit = w.terrainManager.raycastTerrainFast(
                      new R(p.add(new V(0, 0.3, 0)), new V(0, -1, 0), 2),
                      2
                    );
                    return hit?.point ? p.y - hit.point.y : Infinity;
                  })
                );
              }
              const phase =
                motion?.phase === 'reach' && motion.contactDue
                  ? 'contact'
                  : motion?.phase === 'recover' && motion.release > 0.5
                    ? 'recovery'
                    : null;
              if (!q.light && phase && !q.captures[phase])
                q.captures[phase] = document.querySelector('#canvas').toDataURL('image/png');
              if (q.walking && !q.light) {
                const elapsed = performance.now() - q.walkStart;
                for (const [name, at] of [
                  ['walking', 130],
                  ['walking-late', 350],
                ])
                  if (elapsed >= at && !q.captures[name])
                    q.captures[name] = document.querySelector('#canvas').toDataURL('image/png');
              }
              q.frames.push(f);
            };
            q.observer = w.scene.onAfterRenderObservable.add(sample);
            return {
              quantity: q.inv.getItemById(q.item)?.quantity ?? 0,
              sampledVertices: q.vertices.length,
              sampledMeshes: [...new Set(q.vertices.map((v) => v.mesh))],
              position: q.foot.position.asArray(),
              gradeX:
                w.terrainManager.sampleHeightAtEngine(point.x + 0.5, point.z).y -
                w.terrainManager.sampleHeightAtEngine(point.x - 0.5, point.z).y,
              gradeZ:
                w.terrainManager.sampleHeightAtEngine(point.x, point.z + 0.5).y -
                w.terrainManager.sampleHeightAtEngine(point.x, point.z - 0.5).y,
            };
          },
          { point, kind }
        );
        if (kind === 'ore') {
          for (let attempt = 0; attempt < 16; attempt++) {
            const action = page.getByRole('button', { name: /^Collect iron/ });
            if ((await action.count()) && (await action.isEnabled())) break;
            await page.evaluate(() => {
              const w = window,
                q = w.audit,
                c = w.camera.babylonCamera,
                V = c.position.constructor,
                M = w.scene.getTransformMatrix().constructor;
              q.mesh.computeWorldMatrix(true);
              const bounds = q.mesh.getHierarchyBoundingVectors(true),
                engine = w.scene.getEngine(),
                vp = c.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight());
              const p = V.Project(
                V.Center(bounds.min, bounds.max),
                M.Identity(),
                w.scene.getTransformMatrix(),
                vp
              );
              w.camera.meshHead.rotation.x += (p.y / engine.getRenderHeight() - 0.5) * c.fov * 0.65;
              w.camera.meshHead.rotation.y += (p.x / engine.getRenderWidth() - 0.5) * c.fov * 0.65;
            });
            await page.waitForTimeout(120);
          }
          const action = page.getByRole('button', { name: /^Collect iron/ });
          if (!(await action.count()) || !(await action.isEnabled()))
            throw Error(
              'Relocated ore was not the offered provider; fixture must be corrected before judging gameplay'
            );
        }
        const name = `${slope}-${width}-${kind}`;
        const cdp = await context.newCDPSession(page);
        const hud = await cdp.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(`${out}/${name}-hud-before.png`, Buffer.from(hud.data, 'base64'));
        await cdp.detach();
        const actionEpoch = Date.now();
        await page.locator('#canvas').focus();
        await page.keyboard.press('KeyF');
        await page.evaluate(() => {
          window.camera.meshHead.rotation.x = 0.25;
          window.camera.zoomFactor = 0.7;
        });
        let failure = '';
        try {
          await page.waitForFunction(
            (n) => {
              const q = window.audit;
              return (q.inv.getItemById(q.item)?.quantity ?? 0) > n;
            },
            before.quantity,
            { timeout: 12000 }
          );
        } catch (e) {
          failure = 'No grant: ' + String(e).split('\n')[0];
        }
        await page.evaluate(() => {
          const q = window.audit;
          q.walking = true;
          q.walkStart = performance.now();
        });
        await page.keyboard.down('KeyW');
        await page.waitForTimeout(650);
        await page.keyboard.up('KeyW');
        await page.waitForTimeout(250);
        const after = await page.evaluate(() => {
          const q = window.audit;
          window.scene.onAfterRenderObservable.remove(q.observer);
          q.active = false;
          return {
            frames: q.frames,
            captures: q.captures,
            quantity: q.inv.getItemById(q.item)?.quantity ?? 0,
            position: q.foot.position.asArray(),
            renderer: window.scene.getEngine().getGlInfo(),
          };
        });
        for (const [phase, data] of Object.entries(after.captures))
          writeFileSync(`${out}/${name}-${phase}.png`, Buffer.from(data.split(',')[1], 'base64'));
        delete after.captures;
        const row = {
          video: page.video()?.path ? await page.video().path() : null,
          videoActionOffset: (actionEpoch - videoStart) / 1000,
          mode: process.env.COLLECTION_AUDIT_LIGHT
            ? 'light transition observation'
            : 'sampled visible geometry',
          slope,
          width,
          hips,
          arms,
          attachment,
          kind,
          before,
          after,
          failure,
          errors: [...errors],
        };
        const finite = after.frames.map((f) => f.clearance).filter(Number.isFinite);
        const exits = [];
        for (let i = 1; i < after.frames.length; i++) {
          const a = after.frames[i - 1],
            b = after.frames[i];
          if (a.motion && !b.motion && b.quantity > before.quantity && b.ms - a.ms <= 50)
            exits.push(Math.abs(b.root[1] - b.foot[1] - (a.root[1] - a.foot[1])));
        }
        row.build = build;
        row.measurements = {
          minimumVisibleHandClearanceM: finite.length ? Math.min(...finite) : null,
          recoveryExitStepM: exits.length ? Math.max(...exits) : null,
        };
        row.validation = {
          acceptedExactlyOne: after.quantity - before.quantity === 1,
          renderedContactBeforeGrant: after.frames.some(
            (f) =>
              f.motion?.phase === 'reach' && f.motion.contactDue && f.quantity === before.quantity
          ),
          handClearance: process.env.COLLECTION_AUDIT_LIGHT
            ? null
            : finite.length > 0 && Math.min(...finite) >= 0,
          transition: process.env.COLLECTION_AUDIT_LIGHT
            ? exits.length > 0 && Math.max(...exits) < 0.06
            : null,
          movement:
            Math.hypot(
              after.position[0] - before.position[0],
              after.position[2] - before.position[2]
            ) > 0.15,
          pageErrors: errors.length === 0,
        };
        results.push(row);
        writeFileSync(`${out}/${name}.json`, JSON.stringify(row, null, 2));
        console.log(
          JSON.stringify({
            name,
            failure,
            delta: after.quantity - before.quantity,
            minClearance: Math.min(
              ...after.frames.filter((f) => Number.isFinite(f.clearance)).map((f) => f.clearance)
            ),
            phases: [...new Set(after.frames.map((f) => f.motion?.phase).filter(Boolean))],
          })
        );
      }
    }
    await context.close();
  }
} finally {
  writeFileSync(out + '/results.json', JSON.stringify(results, null, 2));
  if (
    results.some(
      (r) => r.error || r.failure || Object.values(r.validation || {}).some((v) => v === false)
    )
  )
    process.exitCode = 1;
  await browser.close();
}
