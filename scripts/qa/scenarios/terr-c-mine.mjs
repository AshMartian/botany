import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { chooseOption } from '../ui-select.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

export default function scenario(options = {}) {
  const natural = options.terrain === 'natural',
    smoke = options.smoke === 'true',
    long = options.long === 'true',
    ramp = options.pattern === 'ramp';
  return {
    mode: 'fixture',
    hypothesis: smoke
      ? 'Published mine planning, immediate controls and reload remain usable.'
      : long
        ? 'A paid spiral mine cuts its own first bench, advances without player driving and retains home, hopper and lift through reload.'
        : 'Spiral planning, paid lift construction, delivery, pause/recovery and reload work through player controls.',
    ...(natural ? {} : { terrain: 'flat' }),
    timeout: long || ramp ? 1_800_000 : 480_000,
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [
      { name: 'power', blueprint: 'wind_turbine_01', x: -14, z: -9 },
      { name: 'power2', blueprint: 'wind_turbine_01', x: 14, z: -9 },
      { name: 'mine', blueprint: 'excavator_01', x: 0, z: 8 },
      { name: 'storage', blueprint: 'storage_depot_01', x: -12, z: 8 },
    ],
    inventory: { iron: 100, wire: 100, regolith: 30 },
    paused: ['mine'],
    async run(qa) {
      const { page, aliases, activate, check, checkpoint, state } = qa;
      const { captureUi, countUiClicks } = await uiAuditHelper();
      const info = {
        project: { metadata: { uiAudit: true } },
        outputPath: (name) => path.join(qa.out, name),
      };
      const capture = (name) => captureUi(page, info, name + '.png');
      const inspector = page.getByTestId('building-inspector');
      async function manage() {
        await qa.inspect('mine');
        const picker = inspector.getByRole('combobox', { name: 'Building task', exact: true });
        if (await picker.isVisible()) await chooseOption(picker, 'manage');
        else await activate(inspector.getByRole('tab', { name: 'Manage', exact: true }));
      }
      await qa.view('overview');
      await checkpoint('overview');
      await qa.view('orbit');
      await checkpoint('oblique');
      const world = await qa.world();
      for (const from of ['power', 'power2']) {
        await qa.tool('Wire');
        await chooseOption(
          world.getByRole('combobox', { name: 'Line source', exact: true }),
          aliases[from]
        );
        await chooseOption(
          world.getByRole('combobox', { name: 'Line destination', exact: true }),
          aliases.mine
        );
        await activate(world.getByTestId('world-connect'));
      }
      await qa.tool('Conveyor');
      await chooseOption(
        world.getByRole('combobox', { name: 'Line source', exact: true }),
        aliases.mine
      );
      await chooseOption(
        world.getByRole('combobox', { name: 'Line destination', exact: true }),
        aliases.storage
      );
      await activate(world.getByTestId('world-connect'));
      await manage();
      await capture('manage-before');
      const count = await countUiClicks(page, qa.touch ? 'pointerup' : false);
      await activate(inspector.getByTestId('quarry-boundary'));
      await page.getByTestId('mine-pattern').selectOption(ramp ? 'ramp' : 'spiral');
      await page.getByTestId('mine-depth').fill(ramp ? '12' : '60');
      await page.getByTestId('mine-depth').press('Tab');
      await page.getByTestId('mine-estimate').waitFor();
      await capture('spiral-preview');
      qa.log(
        'mine-preview',
        await page.evaluate(() => {
          const el = document.querySelector('[data-testid="quarry-editor"]');
          const s = el?.__vueParentComponent?.setupState;
          return { plan: s?.plan, estimate: s?.mineEstimate, text: el?.innerText };
        })
      );
      const before = await state();
      if (natural && !(await page.getByTestId('start-quarry').isEnabled())) {
        const text = await page.getByTestId('quarry-editor').innerText();
        check(
          'natural-plan-rejection-explained',
          /opening|Load|radius|cover|entrance/i.test(text),
          text
        );
        await capture('natural-plan-blocked');
        await activate(page.getByRole('button', { name: 'Cancel quarry boundary', exact: true }));
        const cancelled = await state();
        check(
          'invalid-plan-does-not-spend-or-start',
          !cancelled.production.units[aliases.mine]?.mine &&
            JSON.stringify(before.inventory) === JSON.stringify(cancelled.inventory)
        );
        await count.stop();
        return;
      }
      await activate(page.getByTestId('start-quarry'));
      await page.getByTestId('mine-management').waitFor();
      const started = await qa.waitFor((s) => !!s.production.units[aliases.mine]?.mine?.enabled);
      const original = started.sites.find((s) => s.id === aliases.mine).globalPosition;
      check(
        'starts-real-mine',
        started.production.units[aliases.mine].quarryPlan.mine.pattern ===
          (ramp ? 'ramp' : 'spiral'),
        started.production.units[aliases.mine].mine
      );
      const startClicks = await count.count();
      await count.stop();
      qa.log('mine-start-inputs', {
        pointerActivations: startClicks,
        nativeSelections: 1,
        typedFields: 1,
        wait: 'durable plan save',
      });
      await capture('mine-started');
      await activate(
        page
          .getByTestId('mine-management')
          .locator('summary')
          .filter({ hasText: 'Plan options' })
          .first()
      );
      await capture('plan-options');
      const extension = page.getByTestId('mine-extend-depth');
      const oldDepth = await extension.inputValue();
      await extension.fill('120');
      await extension.press('Tab');
      if (ramp)
        check(
          'ramp-overrange-disabled',
          !(await page.getByTestId('mine-extend').isEnabled()),
          await page.getByTestId('mine-management').innerText()
        );
      await extension.fill(oldDepth);
      await extension.press('Tab');
      await activate(
        page
          .getByTestId('mine-management')
          .locator('summary')
          .filter({ hasText: 'Plan options' })
          .first()
      );
      await activate(page.getByTestId('mine-running'));
      await qa.waitFor((s) => !s.production.units[aliases.mine].mine.enabled);
      await capture('immediate-pause');
      await activate(page.getByTestId('mine-running'));
      await qa.waitFor((s) => s.production.units[aliases.mine].mine.enabled);
      check('immediate-pause-resume-no-apply', true);
      if (smoke) {
        await activate(page.getByTestId('mine-running'));
        await qa.waitFor((s) => !s.production.units[aliases.mine].mine.enabled);
        await capture('published-plan-paused');
        qa.note(
          'Release smoke covers planning, immediate controls and reload. Delivery and autonomous advances are verified in the retained acceptance trials.'
        );
        return;
      }
      if (ramp) {
        const advanced = await qa.waitFor(
          (s) => (s.production.units[aliases.mine]?.mine?.frontier ?? 0) >= 2.5,
          1_500_000
        );
        check(
          'ramp-autonomous-advance',
          advanced.production.units[aliases.mine].mine.frontier >= 2.5,
          advanced.production.units[aliases.mine]
        );
        await capture('ramp-advance');
        await checkpoint('ramp-advance');
        await activate(page.getByTestId('mine-running'));
        await qa.waitFor((s) => !s.production.units[aliases.mine].mine.enabled);
        return;
      }
      const liftCount = await countUiClicks(page, qa.touch ? 'pointerup' : false);
      await activate(
        page
          .getByTestId('mine-management')
          .locator('summary')
          .filter({ hasText: 'Material lift' })
          .first()
      );
      await capture('lift-quote');
      const build = page.getByTestId('mine-install-lift');
      const quotedSections = Number(
        (await page.getByTestId('mine-management').innerText()).match(/Prepay (\d+) sections/)?.[1]
      );
      if (natural && !(await build.isEnabled())) {
        const text = await page.getByTestId('mine-management').innerText();
        check('natural-site-lift-rejection-explained', /Level|Load/.test(text), text);
        await capture('natural-lift-blocked');
        await activate(page.getByTestId('mine-running'));
        await liftCount.stop();
        return;
      }
      await activate(build);
      const funded = await qa.waitFor((s) => !!s.production.units[aliases.mine]?.mine?.lift);
      const after = funded.production.units[aliases.mine].mine.lift;
      check('lift-budget-reserved', after.sections + after.built === quotedSections, after);
      const liftClicks = await liftCount.count();
      await liftCount.stop();
      qa.log('lift-install-inputs', {
        pointerActivations: liftClicks,
        quote: { iron: quotedSections * 2 + 8, wire: quotedSections + 4 },
        beforePack: before.inventory,
        afterPack: funded.inventory,
      });
      await capture('lift-funded');
      await checkpoint('paid-lift');
      const delivered = await qa.waitFor(
        (s) => (s.production.units[aliases.storage]?.stock.regolith ?? 0) > 0,
        240_000
      );
      check(
        'physical-shaft-spoil-reaches-player-conveyor',
        (delivered.production.units[aliases.storage]?.stock.regolith ?? 0) > 0,
        delivered.production.units
      );
      await capture('lift-delivering');
      await checkpoint('lift-delivered');
      await activate(inspector.getByRole('button', { name: 'Pause building', exact: true }));
      await page.waitForTimeout(1500);
      const stopped = await state();
      await page.waitForTimeout(3000);
      const held = await state();
      check(
        'paused-machine-holds-cargo-and-route',
        JSON.stringify(stopped.production.units[aliases.mine].terrC) ===
          JSON.stringify(held.production.units[aliases.mine].terrC),
        {
          stopped: stopped.production.units[aliases.mine],
          held: held.production.units[aliases.mine],
        }
      );
      await capture('paused-recovery');
      await activate(inspector.getByRole('button', { name: 'Resume building', exact: true }));
      if (long) {
        const advanced = await qa.waitFor(
          (s) => (s.production.units[aliases.mine]?.mine?.frontier ?? 0) >= 2.5,
          1_500_000
        );
        check(
          'autonomous-bench-advances-without-driving',
          advanced.production.units[aliases.mine].mine.frontier >= 2.5,
          advanced.production.units[aliases.mine]
        );
        check(
          'home-anchor-is-fixed',
          JSON.stringify(advanced.sites.find((s) => s.id === aliases.mine).globalPosition) ===
            JSON.stringify(original),
          { original, current: advanced.sites.find((s) => s.id === aliases.mine) }
        );
        await capture('autonomous-advance');
        await checkpoint('next-bench');
      }
      await activate(page.getByTestId('mine-running'));
      await qa.waitFor((s) => !s.production.units[aliases.mine].mine.enabled);
      await checkpoint('mine-paused');
      qa.note(
        'Declared fixture funding; terrain assistance is recorded in setup. All commands, cutting, paid lift construction, parcel travel and connection transfers after setup use normal gameplay. No injected ticks or post-setup save edits.'
      );
    },
    async afterReload(qa, before, after) {
      const id = qa.aliases.mine,
        a = before.production.units[id],
        b = after.production.units[id];
      if (!a?.mine) {
        qa.check('rejected-plan-stays-unassigned', !b?.mine);
        return;
      }
      qa.check('mine-remains-paused-after-reload', b.mine?.enabled === false, b.mine);
      if (a.mine.lift)
        qa.check(
          'paid-lift-budget-survives-reload',
          a.mine.lift.built + a.mine.lift.sections === b.mine.lift.built + b.mine.lift.sections,
          { before: a.mine, after: b.mine }
        );
      qa.check('route-frontier-survives-reload', a.mine.frontier === b.mine.frontier, {
        before: a.mine.frontier,
        after: b.mine.frontier,
      });
    },
  };
}
