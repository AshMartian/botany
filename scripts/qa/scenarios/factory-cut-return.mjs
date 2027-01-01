import { chooseOption } from '../ui-select.mjs';
import { observedRegolith } from './factory-move.mjs';
import { verifyGrade } from './structure-terrain-buffer.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
import path from 'node:path';

export default function scenario(options = {}) {
  const full = options.variant === 'full';
  return {
    mode: 'fixture', terrain: 'flat', timeout: 180000,
    hypothesis: 'A declared 0.6m support deficit returns the visible cut yield once; pack overflow remains recoverable before reload.',
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [{ name: 'factory', blueprint: 'industrial_factory_01', x: 0, z: 12, supportOffset: -0.6 }],
    inventory: { iron: full ? 372 : 30, wire: 6, power_core: 2, regolith: full ? 20 : 1, ...(full ? { shovel: 1 } : {}) },
    async run(qa) {
      const { page, activate } = qa;
      const { captureUi, countUiClicks } = await uiAuditHelper();
      const info = { project: { metadata: { uiAudit: true } }, outputPath: (name) => path.join(qa.out, name) };
      qa.note('Prepared flat-terrain reproduction of a factory floor below its surroundings. It establishes material-return behavior, not natural placement or fresh-save economy.');
      const initial = await page.evaluate(() => {
        const i = window.__colonyStores().get('inventory');
        return { used: i.items.filter((s) => s.position.type === 'inventory').length, capacity: i.maxInventorySize };
      });
      if (full) qa.check('declared-pack-starts-full', initial.used === initial.capacity, initial);
      const ui = await qa.inspect('factory');
      await qa.checkpoint('default-factory-inspection');
      await captureUi(page, info, 'default-inspector.png');
      await activate(ui.getByTestId('open-factory-routing'));
      await chooseOption(page.getByRole('combobox', { name: 'Factory task', exact: true }), 'layout');
      const expansion = page.locator('.expansion');
      const text = await expansion.innerText();
      const yieldQty = Number(text.match(/Leveling returns\s+(\d+)\s+Regolith/)?.[1] ?? 0);
      qa.check('visible-positive-cut-return', yieldQty > 0, { text, yieldQty });
      await page.getByTestId('factory-expand').scrollIntoViewIfNeeded();
      await expansion.getByText('Leveling returns ' + yieldQty + ' Regolith', { exact: true }).scrollIntoViewIfNeeded();
      await qa.checkpoint('positive-return-quote');
      await captureUi(page, info, 'positive-return.png');
      const before = await observedRegolith(qa);
      const counter = await countUiClicks(page, qa.touch);
      await activate(page.getByTestId('factory-expand'));
      await qa.waitFor((s) => s.production.units[qa.aliases.factory]?.bays?.length === 8);
      await page.getByText('Floor expanded. 8 machine slots available.', { exact: true }).first().waitFor();
      const after = await observedRegolith(qa);
      qa.check('cut-return-matches-visible-quote-once', after.total - before.total === yieldQty, { yieldQty, before, after });
      qa.log('positive-return-command-count', { actions: await counter.count(), input: qa.touch ? 'touchend' : 'click' });
      await counter.stop();
      await verifyGrade(qa, 'factory', 'cut-expanded-factory');
      if (full) {
        qa.check('overflow-visible-in-world', after.ground > 0, after);
        await qa.checkpoint('full-pack-overflow');
        // The existing inventory tab lets the player store iron stacks to free pack room.
        await qa.inspect('factory');
        await activate(page.getByTestId('building-inspector').getByRole('tab', { name: 'Inventory', exact: true }));
        for (let n = 0; n < 12; n++) {
          const stockBefore = (await qa.state()).production.units[qa.aliases.factory]?.stock?.iron ?? 0;
          const iron = page.locator('[data-shelf="pack"] button[aria-label^="Iron ·"]').first();
          await activate(iron);
          await activate(page.getByRole('button', { name: /^Store \d+ Iron$/, exact: false }));
          await qa.waitFor((s) => (s.production.units[qa.aliases.factory]?.stock?.iron ?? 0) > stockBefore);
        }
        await qa.walk();
        await page.keyboard.press('KeyI');
        const shovelSlot = await page.evaluate(() => window.__colonyStores().get('inventory').items.find((s) => s.id === 'shovel').position.index);
        const pageNumber = Math.floor(shovelSlot / 27) + 1;
        await activate(page.getByRole('button', { name: 'Bay ' + pageNumber, exact: true }));
        await activate(page.locator('.inventory-slot').filter({ has: page.locator('[data-item-id="shovel"]') }));
        await activate(page.getByRole('button', { name: 'Wield', exact: true }));
        await page.waitForFunction(() => window.__colonyStores().get('inventory').loadout.hand?.id === 'shovel');
        await activate(page.getByRole('button', { name: 'Close inventory', exact: true }));
        qa.note('Overflow recovery uses the normal Wield action for the declared shovel, then world taps. Earlier recovery attempts stopped in the QA targeting adapter; they do not establish a game pickup failure.');
        // Read projection and camera direction only. Every approach/pickup is a real tap.
        for (let n = 0; n < 32 && (await observedRegolith(qa)).ground > 0; n++) {
          const target = await page.evaluate(() => {
            const s = window.scene, c = s.activeCamera;
            const m = s.meshes.find((m) => m.metadata?.isWorldDrop && m.metadata.itemType === 'regolith' && !m.isDisposed());
            if (!m) return null;
            const V = c.position.constructor, M = s.getTransformMatrix().constructor;
            const p = V.Project(m.getAbsolutePosition(), M.Identity(), s.getTransformMatrix(), c.viewport.toGlobal(innerWidth, innerHeight));
            const f = c.getForwardRay().direction, d = m.getAbsolutePosition().subtract(c.position);
            const yaw = Math.atan2(Math.sin(Math.atan2(d.x, d.z) - Math.atan2(f.x, f.z)), Math.cos(Math.atan2(d.x, d.z) - Math.atan2(f.x, f.z)));
            const hit = document.elementFromPoint(p.x, p.y);
            const picked = s.pick(p.x, p.y);
            const isDrop = picked?.pickedMesh?.metadata?.isWorldDrop === true;
            return { x: p.x, y: p.y, visible: p.z > 0 && p.z < 1 && p.x > 5 && p.x < innerWidth - 5 && p.y > 50 && p.y < innerHeight - 120 && ['canvas', 'controller_look'].includes(hit?.id), isDrop, picked: picked?.pickedMesh?.name, depth: p.z, hit: hit?.id, yaw, pitch: Math.atan2(-d.y, Math.hypot(d.x, d.z)) - Math.atan2(-f.y, Math.hypot(f.x, f.z)), width: innerWidth, height: innerHeight };
          });
          if (!target) break;
          qa.log('overflow-pickup-target', { attempt: n + 1, ...target });
          if (target.visible && target.isDrop) { await page.touchscreen.tap(target.x, target.y); await page.waitForTimeout(2000); }
          else if (target.visible) { await qa.holdKey('KeyD', 1000); }
          else { await qa.drag(target.width * 0.5, target.height * 0.4, Math.max(-target.width * 0.35, Math.min(target.width * 0.35, target.yaw / 0.004)), Math.max(-100, Math.min(100, target.pitch / 0.004))); await page.waitForTimeout(250); }
        }
        const recovered = await observedRegolith(qa);
        qa.check('overflow-recovered-through-player-input', recovered.ground === 0 && recovered.total === after.total, { after, recovered });
        await qa.checkpoint('overflow-recovered');
      } else qa.check('cut-return-fits-pack', after.ground === 0, after);
    },
    async afterReload(qa, before, after) {
      await verifyGrade(qa, 'factory', 'reloaded-cut-expanded-factory');
      const quantity = (s) => s.inventory.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0);
      qa.check('cut-return-retained-after-reload', quantity(before) === quantity(after), { before: quantity(before), after: quantity(after) });
      qa.check('paid-expansion-retained', after.production.units[qa.aliases.factory]?.bays?.length === 8, after.production.units[qa.aliases.factory]);
    },
  };
}
