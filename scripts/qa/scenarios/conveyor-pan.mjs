import {
  requireContinuation,
  actualEntry,
  nativeReady,
  settlePlayerSave,
  reloadVerifier,
} from './conveyor-common.mjs';
export default function (options = {}) {
  requireContinuation(options);
  return {
    mode: 'fixture',
    touch: options.touch === 'true',
    timeout: 180000,
    hypothesis:
      'Native Manage camera pans move only the camera, leaving Terr-A, pending work and materials unchanged across desktop/touch and exact reload.',
    async run(qa) {
      await actualEntry(qa, 'actual-entry-before-manage-pan');
      await nativeReady(qa);
      const { page, activate: a, aliases: id } = qa,
        panel = page.getByTestId('building-inspector');
      if (await panel.isVisible())
        await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      await settlePlayerSave(qa);
      const start = await qa.state(),
        profiles = qa.touch
          ? [
              { width: 844, height: 390 },
              { width: 390, height: 844 },
            ]
          : [{ width: 1280, height: 800 }];
      for (const viewport of profiles) {
        const previous = page.viewportSize();
        if (previous.width !== viewport.width || previous.height !== viewport.height) {
          await page.setViewportSize(viewport);
          qa.log('normal-orientation-resize', {
            before: previous,
            after: page.viewportSize(),
            touch: qa.touch,
          });
        }
        const beforeActor = await qa.state(),
          ui = await qa.world();
        if (await panel.isVisible())
          await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
        await a(ui.getByRole('button', { name: 'Manage', exact: true }));
        const pin = ui.locator('[data-pin=' + JSON.stringify(id.processor) + ']');
        for (let n = 0; n < 12; n++) {
          try {
            await pin.focus({ timeout: 500 });
            await pin.click({ trial: true, timeout: 500 });
            break;
          } catch {
            await a(ui.getByRole('button', { name: 'Zoom out', exact: true }));
          }
        }
        await a(pin);
        await panel.waitFor({ state: 'visible' });
        const panMode = ui.getByRole('button', { name: 'Pan', exact: true });
        if (await panMode.isVisible()) {
          if ((await panMode.getAttribute('aria-pressed')) !== 'true') await a(panMode);
          qa.log('explicit-native-Pan-mode', {
            pressed: await panMode.getAttribute('aria-pressed'),
          });
        } else
          qa.log('explicit-native-Pan-gesture', {
            gesture: qa.touch ? 'two-finger-pan' : 'right-button-pan',
          });
        let last,
          stable = 0;
        const frameTrace = [];
        for (let n = 0; n < 35 && stable < 3; n++) {
          const c = await page.evaluate(() => {
            const c = window.scene.activeCamera,
              t = c.getTarget();
            return [
              c.position.x,
              c.position.y,
              c.position.z,
              t.x,
              t.y,
              t.z,
              c.rotation.x,
              c.rotation.y,
              c.rotation.z,
              ...c.getTransformationMatrix().m,
            ];
          });
          const delta = last ? Math.max(...c.map((v, i) => Math.abs(v - last[i]))) : null;
          stable = delta !== null && delta < 0.000001 ? stable + 1 : 0;
          frameTrace.push({ n, delta, stable, cameraAndTarget: c });
          last = c;
          if (stable < 3) await page.waitForTimeout(150);
        }
        qa.check('camera-initial-framing-settled-' + viewport.width, stable >= 3, frameTrace);
        const gesture = await page.evaluate(() => {
          for (const fy of [0.1, 0.17, 0.24, 0.35, 0.5])
            for (const fx of [0.2, 0.4, 0.6, 0.75])
              for (const dx of [60, -60]) {
                const x = innerWidth * fx,
                  y = innerHeight * fy;
                const clear = [0, 0.5, 1].every((n) =>
                  [0, 16].every((offset) => {
                    const qx = x + dx * n + offset,
                      qy = y + offset,
                      el = document.elementFromPoint(qx, qy);
                    return (
                      qx > 5 &&
                      qx < innerWidth - 5 &&
                      qy > 5 &&
                      qy < innerHeight - 5 &&
                      !!el?.closest('[data-testid="world-ground"]') &&
                      !el.closest(
                        'button,input,select,textarea,[data-pin],[data-route],[role=dialog],header,nav,.world-toolbar,.line-panel,[data-testid="building-inspector"]'
                      )
                    );
                  })
                );
                if (clear) return { x, y, dx, dy: 0 };
              }
          return null;
        });
        qa.check('native-Manage-pan-clear-origin-' + viewport.width, !!gesture, gesture);
        const cameraObservation = () =>
          page.evaluate(() => {
            const c = window.scene.activeCamera,
              t = c.getTarget();
            return {
              target: { x: t.x, y: t.y, z: t.z },
              rotation: { x: c.rotation.x, y: c.rotation.y, z: c.rotation.z },
            };
          });
        const beforeTarget = await cameraObservation(),
          beforeCamera = (await qa.state()).camera.position;
        await qa.drag(gesture.x, gesture.y, gesture.dx, gesture.dy, true);
        const samples = [];
        for (let n = 0; n < 10; n++) {
          const state = await qa.state(),
            flags = await page.evaluate(() => {
              const p = window.__colonyStores().get('player'),
                m = (p.selfPlayer ?? p.getPlayer(p.selfPlayerId)).move;
              return { forward: { ...m.forward }, speed: m.speed, rollSpeed: m.rollSpeed };
            });
          samples.push({
            n,
            geographic: state.geographicPlayer,
            flags,
            delta: Math.hypot(
              state.geographicPlayer.x - beforeActor.geographicPlayer.x,
              state.geographicPlayer.z - beforeActor.geographicPlayer.z
            ),
          });
          await page.waitForTimeout(200);
        }
        const afterTarget = await cameraObservation(),
          afterCamera = (await qa.state()).camera.position;
        qa.check(
          'Manage-pan-translates-target-' + viewport.width,
          Math.hypot(
            afterTarget.target.x - beforeTarget.target.x,
            afterTarget.target.y - beforeTarget.target.y,
            afterTarget.target.z - beforeTarget.target.z
          ) > 0.1 &&
            Math.hypot(
              afterTarget.rotation.x - beforeTarget.rotation.x,
              afterTarget.rotation.y - beforeTarget.rotation.y,
              afterTarget.rotation.z - beforeTarget.rotation.z
            ) < 0.001,
          { before: beforeTarget, after: afterTarget }
        );
        qa.check(
          'Manage-pan-moves-camera-' + viewport.width,
          Math.hypot(
            afterCamera.x - beforeCamera.x,
            afterCamera.y - beforeCamera.y,
            afterCamera.z - beforeCamera.z
          ) > 0.01,
          { beforeCamera, afterCamera }
        );
        qa.check(
          'Manage-pan-keeps-player-still-' + viewport.width,
          samples.every(
            (s) =>
              s.delta < 0.001 &&
              !s.flags.forward.front &&
              !s.flags.forward.back &&
              !s.flags.forward.left &&
              !s.flags.forward.right &&
              !s.flags.forward.isMoving &&
              s.flags.speed === 0 &&
              s.flags.rollSpeed === 0
          ),
          { before: beforeActor.geographicPlayer, samples }
        );
        const bounds = await panel.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return {
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
            inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            overflow: el.scrollWidth - el.clientWidth,
          };
        });
        qa.check(
          'Manage-pan-inspector-whole-' + viewport.width,
          bounds.inside && bounds.overflow <= 1,
          bounds
        );
        await qa.checkpoint('Manage-pan-' + viewport.width);
        await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
        await qa.walk();
        await settlePlayerSave(qa);
      }
      const end = await qa.state();
      qa.check(
        'Manage-pan-keeps-all-work-and-pack',
        JSON.stringify(start.production) === JSON.stringify(end.production) &&
          JSON.stringify(start.inventory) === JSON.stringify(end.inventory),
        { before: start.production, after: end.production, pack: end.inventory }
      );
      await qa.checkpoint('camera-only-final-ground');
      qa.note(
        'Native camera pan only; no movement keys, resource transfers, mining, grants, new orders, forced-save or pose/clock changes.'
      );
    },
    afterReload: reloadVerifier({ ...options, 'material-only': 'false' }),
  };
}
