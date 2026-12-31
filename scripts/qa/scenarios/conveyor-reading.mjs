import { requireContinuation } from './conveyor-common.mjs';
// Exact-save UI follow-up. No new buildings, goods, mining or injected clocks.
export default function scenario(options = {}) {
  requireContinuation(options);
  return {
    mode: 'fixture',
    timeout: 150000,
    hypothesis:
      'The retained worker order can be inspected as a real nearby blocked readout beside expanded auger settings, without clipped controls, spending or lost inventory.',
    async run(qa) {
      const { page, activate: a, aliases: id } = qa;
      const inspector = page.getByTestId('building-inspector');
      await page.waitForFunction(
        () => {
          const d = window.terrainManager?.debugStatus?.();
          return d && d.loadingChunks === 0 && d.fullyLoadedChunks >= 9 && window.scene.isReady();
        },
        null,
        { timeout: 45000 }
      );
      async function inspectProcessor() {
        if (!qa.touch) return qa.inspect('processor');
        const ui = await qa.world();
        if (await inspector.isVisible())
          await a(inspector.getByRole('button', { name: 'Close building inspector', exact: true }));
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
        await inspector.waitFor({ state: 'visible' });
        const bounds = await inspector.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return {
            x: r.x,
            y: r.y,
            width: r.width,
            height: r.height,
            inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
            overflow: el.scrollWidth - el.clientWidth,
          };
        });
        qa.check('portrait-inspector-whole', bounds.inside && bounds.overflow <= 1, bounds);
      }
      if (options.visual === 'true')
        for (const name of ['rover', 'miner', 'storage']) {
          await qa.inspect(name);
          const fit = inspector.getByRole('button', { name: 'Fit route', exact: true });
          if (await fit.isVisible()) await a(fit);
          await a(inspector.getByRole('button', { name: 'Close building inspector', exact: true }));
          const ui = page.getByTestId('world-build-view');
          let framed = false;
          for (let n = 0; n < 24; n++) {
            const frame = await page.evaluate((id) => {
              const s = window.scene,
                c = s.activeCamera,
                V = c.position.constructor,
                M = s.getTransformMatrix().constructor;
              const meshes = s.meshes.filter(
                (m) =>
                  m.metadata?.buildingId === id &&
                  m.isVisible &&
                  m.isEnabled() &&
                  m.getTotalVertices() > 0
              );
              if (!meshes.length) throw Error('No rendered physical machine ' + id);
              const project = (p) =>
                V.Project(
                  p,
                  M.Identity(),
                  c.getTransformationMatrix(),
                  c.viewport.toGlobal(innerWidth, innerHeight)
                );
              const world = meshes.flatMap((m) => m.getBoundingInfo().boundingBox.vectorsWorld),
                wx = world.map((p) => p.x),
                wy = world.map((p) => p.y),
                wz = world.map((p) => p.z);
              const center = new V(
                  (Math.min(...wx) + Math.max(...wx)) / 2,
                  (Math.min(...wy) + Math.max(...wy)) / 2,
                  (Math.min(...wz) + Math.max(...wz)) / 2
                ),
                point = project(center),
                corners = world.map(project),
                xs = corners.map((p) => p.x),
                ys = corners.map((p) => p.y);
              const x = innerWidth * 0.48,
                y = innerHeight * 0.58;
              return {
                meshes: meshes.map((m) => m.name),
                point: { x: point.x, y: point.y },
                width: Math.max(...xs) - Math.min(...xs),
                height: Math.max(...ys) - Math.min(...ys),
                x,
                y,
                dx: Math.max(-120, Math.min(120, x - point.x)),
                dy: Math.max(-100, Math.min(100, y - point.y)),
                clear: !!document.elementFromPoint(x, y)?.closest('[data-testid="world-ground"]'),
              };
            }, id[name]);
            qa.log('physical-model-framing', { name, n, ...frame });
            if (Math.hypot(frame.dx, frame.dy) > 25) {
              qa.check('clear-physical-framing-' + name + '-' + n, frame.clear, frame);
              await qa.drag(frame.x, frame.y, frame.dx, frame.dy, true);
              continue;
            }
            if (Math.max(frame.width, frame.height) < 135) {
              await a(ui.getByRole('button', { name: 'Zoom in', exact: true }));
              continue;
            }
            qa.check('physical-model-close-' + name, true, frame);
            framed = true;
            break;
          }
          qa.check('physical-model-framed-' + name, framed, {});
          if (name === 'rover') {
            const orbit = ui.getByRole('button', { name: 'Orbit', exact: true });
            if ((await orbit.getAttribute('aria-pressed')) !== 'true') await a(orbit);
            const point = await page.evaluate(() => {
              for (const [fx, fy] of [
                [0.48, 0.58],
                [0.3, 0.5],
                [0.6, 0.6],
              ]) {
                const x = innerWidth * fx,
                  y = innerHeight * fy;
                if (
                  [0, 1].every((n) =>
                    document
                      .elementFromPoint(x + n * 60, y - n * 60)
                      ?.closest('[data-testid="world-ground"]')
                  )
                )
                  return { x, y };
              }
              return null;
            });
            qa.check('clear-oblique-gesture', !!point, point);
            const before = (await qa.state()).camera.position;
            await qa.drag(point.x, point.y, 60, -60);
            await a(orbit);
            const after = (await qa.state()).camera.position;
            qa.check(
              'physical-close-orbit-actually-moves',
              Math.hypot(after.x - before.x, after.y - before.y, after.z - before.z) > 0.01,
              { before, after }
            );
          }
          await qa.checkpoint('physical-close-' + name);
        }
      if (options['visual-only'] === 'true') {
        qa.note('Normal3D-only inspection; no orders or resource actions.');
        return;
      }
      await inspectProcessor();
      const choose = async (control, value) => {
        await a(control);
        await a(
          page
            .locator('#' + (await control.getAttribute('aria-controls')))
            .locator('[role=option][data-value=' + JSON.stringify(value) + ']')
        );
      };
      await choose(
        inspector.getByRole('combobox', { name: 'Automatic recipe', exact: true }),
        'craft_wire'
      );
      if (!((await qa.state()).production.units[id.processor].batches > 0)) {
        await inspector.getByRole('spinbutton', { name: 'Batches', exact: true }).fill('1');
        await a(inspector.getByTestId('queue-order'));
      }
      const resume = inspector.getByRole('button', { name: 'Resume building', exact: true });
      if (await resume.isVisible()) await a(resume);
      await qa.waitFor(
        (s) => s.production.units[id.processor]?.status === 'Waiting for ingredients'
      );
      await qa.checkpoint('blocked-inspector');
      await a(inspector.getByRole('button', { name: 'Close building inspector', exact: true }));
      await qa.walk();
      const slot = await page.evaluate(
        () => window.__colonyStores().get('inventory').getItemById('auger').position.index
      );
      await a(
        page.locator('.hotbar-slot[data-inventory-index=' + JSON.stringify(String(slot)) + ']')
      );
      const trace = [];
      const observe = () =>
        page.evaluate((id) => {
          const store = window.__colonyStores(),
            glance = store.get('machineGlance'),
            s = window.scene,
            c = s.activeCamera;
          const meshes = s.meshes
            .filter(
              (m) =>
                m.metadata?.station?.buildingId === id &&
                m.isVisible &&
                m.isEnabled() &&
                m.getTotalVertices() > 0
            )
            .sort((a, b) => b.getTotalVertices() - a.getTotalVertices());
          if (!meshes.length) throw Error('No rendered worker mesh');
          const t = meshes[0].getBoundingInfo().boundingBox.centerWorld,
            ray = c.getForwardRay(),
            p = ray.origin,
            f = ray.direction;
          const dx = t.x - p.x,
            dy = t.y - p.y,
            dz = t.z - p.z;
          let yaw = Math.atan2(dx, dz) - Math.atan2(f.x, f.z);
          yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
          return {
            target: glance.target,
            near: glance.near,
            indicator: glance.indicator,
            aimDistance: Math.hypot(dx, dy, dz),
            yaw,
            pitch: Math.asin(dy / Math.hypot(dx, dy, dz)) - Math.asin(f.y),
            average: window.average || 1,
            foot: window.__GAME_DEBUG__.getState().playerPosition,
            mesh: meshes[0].name,
            point: { x: t.x, y: t.y, z: t.z },
          };
        }, id.processor);
      let reached = false;
      for (let approach = 0; approach < 12 && !reached; approach++) {
        const start = await page.evaluate((touch) => {
          for (const [fx, fy] of [
            [0.52, 0.48],
            [0.65, 0.4],
            [0.4, 0.4],
            [0.75, 0.6],
          ]) {
            const x = innerWidth * fx,
              y = innerHeight * fy,
              el = document.elementFromPoint(x, y);
            if (touch ? !!el?.closest('#controller_look') : el?.id === 'canvas') return { x, y };
          }
          return null;
        }, qa.touch);
        qa.check('clear-native-look-origin-' + approach, !!start, start);
        const session = qa.touch ? await page.context().newCDPSession(page) : null;
        let x = start.x,
          y = start.y;
        const move = async (dx, dy) => {
          x += dx;
          y += dy;
          if (session)
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ x, y, id: 3 }],
            });
          else await page.mouse.move(x, y);
        };
        if (session)
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x, y, id: 3 }],
          });
        else {
          await page.mouse.move(x, y);
          await page.mouse.down({ button: 'right' });
        }
        try {
          // Activate one real drag first; later fine corrections stay in the same gesture.
          await move(qa.touch ? 12 : 6, 0);
          await page.waitForTimeout(180);
          for (let n = 0; n < 18; n++) {
            const seen = await observe();
            trace.push({ approach, n, ...seen });
            qa.log('native-look-observation', { approach, n, ...seen });
            if (seen.target === id.processor && seen.indicator) {
              reached = seen.near;
              break;
            }
            if (seen.aimDistance > 8 && Math.abs(seen.yaw) < 0.008 && Math.abs(seen.pitch) < 0.008)
              break;
            const dx = Math.max(-100, Math.min(100, (seen.yaw / (0.004 * seen.average)) * 0.7)),
              dy = Math.max(-70, Math.min(70, (-seen.pitch / (0.004 * seen.average)) * 0.7));
            if (
              x + dx < 10 ||
              x + dx > page.viewportSize().width - 10 ||
              y + dy < 10 ||
              y + dy > page.viewportSize().height - 10
            )
              break;
            await move(dx, dy);
            await page.waitForTimeout(180);
          }
        } finally {
          if (session) {
            await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await session.detach();
          } else await page.mouse.up({ button: 'right' });
        }
        if (reached) break;
        const last = await observe();
        if (Math.abs(last.yaw) > 0.03 || Math.abs(last.pitch) > 0.03) continue;
        qa.log('normal-aligned-approach', { approach, observed: last });
        if (qa.touch) {
          const box = await page.locator('#controller_box_move').boundingBox(),
            x = box.x + box.width / 2,
            y = box.y + box.height / 2,
            moveSession = await page.context().newCDPSession(page);
          try {
            await moveSession.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [{ x, y, id: 4 }],
            });
            await moveSession.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ x, y: y - 45, id: 4 }],
            });
            await page.waitForTimeout(550);
            await moveSession.send('Input.dispatchTouchEvent', {
              type: 'touchEnd',
              touchPoints: [],
            });
          } finally {
            await moveSession.detach();
          }
        } else await qa.holdKey('KeyW', 550);
        await page.waitForTimeout(200);
      }
      const final = await observe();
      qa.check(
        'native-aim-reaches-nearby-blocked-worker',
        reached && final.target === id.processor && final.near && final.indicator,
        { trace, final }
      );
      const tool = page.locator('.tool-title');
      if ((await tool.getAttribute('aria-expanded')) === 'false') await a(tool);
      const pack = JSON.stringify((await qa.state()).inventory);
      await a(page.getByRole('slider', { name: 'Dig radius', exact: true }));
      await page.waitForTimeout(250);
      const reading = page.getByTestId('machine-glance');
      const show = reading.getByRole('button', { name: 'Show details', exact: true });
      if (await show.isVisible()) await a(show);
      const bounds = await reading.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          t = document.querySelector('.tool-overlay').getBoundingClientRect();
        return {
          text: el.innerText,
          hasStats: !!el.querySelector('.stats'),
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
          inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
          toolClear: !(
            r.left < t.right &&
            t.left < r.right &&
            r.top < t.bottom &&
            t.top < r.bottom
          ),
          outsideDock: !el.closest('.gameplay-action-dock'),
          overflow: el.scrollWidth - el.clientWidth,
          verticalScroll: el.scrollHeight - el.clientHeight,
        };
      });
      qa.check(
        'blocked-reading-clear-beside-auger',
        bounds.inside &&
          bounds.toolClear &&
          bounds.outsideDock &&
          bounds.overflow <= 1 &&
          /Iron/.test(bounds.text) &&
          bounds.hasStats,
        bounds
      );
      qa.check(
        'radius-input-keeps-pack',
        JSON.stringify((await qa.state()).inventory) === pack,
        {}
      );
      await qa.checkpoint('nearby-blocked-reading-auger');
      // Keep the new real order paused, preserving it without supplying/granting inputs.
      await inspectProcessor();
      await a(inspector.getByRole('button', { name: 'Pause building', exact: true }));
      qa.note(
        'Readout follows normal continuous look drag and, if needed, native forward movement. No aim()/camera setters, resource grants, mining or clock override.'
      );
    },
    async afterReload(qa, before, after) {
      const id = qa.aliases.miner;
      const mine = (s) => ({
        ore: s.production.ore,
        excavation: s.production.excavation,
        drill: s.production.units[id].drill,
        cursor: s.production.units[id].oreCursor,
        frame: s.production.units[id].oreCursorFrame,
        maps: s.production.units[id].oreCursors,
      });
      qa.check(
        'retained-mining-and-inflight-custody',
        JSON.stringify(mine(before)) === JSON.stringify(mine(after)),
        { before: mine(before), after: mine(after) }
      );
      qa.check(
        'pack-survives-readout-reload',
        JSON.stringify(before.inventory) === JSON.stringify(after.inventory),
        { before: before.inventory, after: after.inventory }
      );
    },
  };
}
