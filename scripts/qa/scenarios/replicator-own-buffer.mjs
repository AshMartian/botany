import { factoryUi } from './shared-factory-ui.mjs';

export default {
  mode: 'fixture',
  timeout: 360000,
  hypothesis:
    'A Replicator crafts manually from its own buffer with no carried Iron and no depot; queued and repeat work use its buffer but never pull from the player pack.',
  location: { latitude: 16.875, longitude: -106.875 },
  layout: [
    { name: 'wind', blueprint: 'wind_turbine_01', x: -10, z: -8 },
    { name: 'replicator', blueprint: 'replicator_01', x: 0, z: 8 },
  ],
  prepared: {
    lines: [{ kind: 'wire', from: 'wind', to: 'replicator' }],
    stock: { replicator: { iron: 14 } },
  },
  async run(qa) {
    const ui = await factoryUi(qa),
      id = qa.aliases.replicator;
    const count = (s, item) =>
      s.inventory.filter((i) => i.id === item).reduce((n, i) => n + i.quantity, 0);
    await qa.view('overview');
    await qa.checkpoint('solo-overview');
    await qa.view('orbit');
    await qa.checkpoint('solo-oblique');
    await qa.view('ground');
    await qa.checkpoint('solo-ground');
    const before = await qa.state();
    qa.check(
      'no-depot-or-pack-funding',
      before.sites.every((s) => s.blueprintId !== 'storage_depot_01') &&
        count(before, 'iron') === 0,
      before.inventory
    );
    await ui.task('replicator', 'craft');
    await ui.capture('buffer-craft-entry');
    await qa.activate(
      ui.panel.getByRole('button', { name: 'Craft Photovoltaic Cell details', exact: true })
    );
    await qa.activate(qa.page.getByRole('button', { name: 'How to make Wire', exact: true }));
    await ui.capture('nested-wire-guide-uses-buffer');
    const guide = qa.page.getByTestId('resource-recipe-guide');
    const guideAction = guide.getByTestId('ingredient-craft-craft_wire');
    const body = qa.page.locator('.catalog-popover-body');
    const bodyBounds = await body.boundingBox(),
      actionBounds = await guideAction.boundingBox();
    if (actionBounds.y + actionBounds.height > bodyBounds.y + bodyBounds.height) {
      const x = bodyBounds.x + bodyBounds.width / 2,
        y = bodyBounds.y + bodyBounds.height - 60;
      if (qa.touch) await qa.drag(x, y, 0, -Math.min(220, bodyBounds.height - 100));
      else {
        await qa.page.mouse.move(x, y);
        await qa.page.mouse.wheel(0, 320);
      }
      qa.log('ingredient-guide-scroll', { device: qa.touch ? 'touch' : 'pointer' });
    }
    await qa.activate(guideAction);
    await qa.waitFor(
      (s) =>
        s.production.units[id].stock.iron === 12 && count(s, 'wire') === count(before, 'wire') + 3
    );
    qa.check('nested-guide-crafts-from-buffer-once', true, (await qa.state()).production.units[id]);
    await ui.capture('nested-guide-paid-success');
    await qa.activate(
      guide.getByRole('button', { name: 'Back to Craft Photovoltaic Cell', exact: true })
    );
    await guide.waitFor({ state: 'hidden' });
    qa.log('ingredient-guide-back');
    await qa.activate(
      qa.page.getByRole('button', { name: 'Close Craft Photovoltaic Cell', exact: true })
    );
    await qa.page
      .getByRole('dialog', { name: 'Craft Photovoltaic Cell', exact: true })
      .waitFor({ state: 'hidden' });
    await qa.activate(ui.panel.getByRole('button', { name: 'Craft Wire details', exact: true }));
    const directBefore = await qa.state();
    const craft = ui.panel.getByTestId('craft-button-craft_wire');
    const targetBefore = await craft.boundingBox();
    await qa.activate(craft);
    const made = await qa.waitFor(
      (s) =>
        count(s, 'wire') === count(directBefore, 'wire') + 3 &&
        s.production.units[id].stock.iron === 10
    );
    qa.check(
      'manual-craft-debits-buffer-once',
      made.production.units[id].stock.iron === 10,
      made.production.units[id]
    );
    const targetAfter = await craft.boundingBox();
    qa.check(
      'feedback-keeps-repeat-target-stable',
      Math.abs(targetAfter.x - targetBefore.x) < 1 && Math.abs(targetAfter.y - targetBefore.y) < 1,
      { before: targetBefore, after: targetAfter }
    );
    const feedback = qa.page.getByTestId('craft-feedback-toast');
    const feedbackBounds = await feedback.boundingBox(),
      viewport = qa.page.viewportSize();
    qa.check(
      'craft-confirmation-visible-without-scrolling',
      !!feedbackBounds &&
        feedbackBounds.y >= 0 &&
        feedbackBounds.y + feedbackBounds.height <= viewport.height &&
        (await feedback.evaluate((e) => {
          const r = e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        })),
      feedbackBounds
    );
    await ui.capture('manual-buffer-success');
    await ui.move('replicator', 'iron', 'take');
    const empty = await qa.state();
    qa.check(
      'buffer-emptied-through-inventory',
      !empty.production.units[id].stock.iron && count(empty, 'iron') === 10,
      empty.inventory
    );
    await ui.task('replicator', 'craft');
    await ui.capture('craft-uses-pack-after-buffer-empty');
    await ui.queue('replicator', 'craft_wire');
    await qa.page.waitForTimeout(5000);
    let state = await qa.state();
    qa.check(
      'automation-does-not-spend-player-pack',
      count(state, 'iron') === 10 && !state.production.completed.craft_wire,
      state.production.units[id]
    );
    await ui.capture('automation-waits-with-pack-iron');
    for (let stack = 0; stack < 12 && count(await qa.state(), 'iron') > 0; stack++)
      await ui.move('replicator', 'iron', 'store');
    qa.check(
      'all-pack-stacks-returned-through-controls',
      count(await qa.state(), 'iron') === 0,
      (await qa.state()).inventory
    );
    state = await qa.waitFor((s) => (s.production.completed.craft_wire ?? 0) >= 1, 90000);
    qa.check(
      'same-queued-job-resumes-from-buffer',
      state.production.units[id].stock.wire === 3,
      state.production.units[id]
    );
    await ui.pause('replicator', true);
    await ui.queue('replicator', 'craft_wire', 1);
    await ui.task('replicator', 'queue');
    qa.check(
      'one-inspector-resume-action',
      (await ui.panel.getByRole('button', { name: 'Resume building', exact: true }).count()) ===
        1 && (await ui.panel.getByRole('button', { name: 'Power on', exact: true }).count()) === 0,
      await ui.panel.innerText()
    );
    await ui.capture('paused-queue-single-recovery');
    const recoveryStart = await qa.page.evaluate(() => ({ ...window.__factoryInputs }));
    qa.log('recovery-count-start', {
      state: 'Paused Queue open, funded buffer',
      counts: recoveryStart,
    });
    await qa.activate(ui.panel.getByRole('button', { name: 'Resume building', exact: true }));
    await qa.waitFor((s) => s.production.units[id].progress > 0, 10000);
    const processingCounts = await qa.page.evaluate(() => ({ ...window.__factoryInputs }));
    await ui.capture('single-resume-processing');
    await qa.activate(
      ui.panel.getByRole('button', { name: 'Close building inspector', exact: true })
    );
    await qa.walk();
    const worldBefore = await qa.state();
    const joystick = qa.page.getByLabel('Movement joystick');
    let control = 'keyboard';
    if (qa.touch && (await joystick.isVisible())) {
      const r = await joystick.boundingBox();
      await qa.drag(r.x + r.width / 2, r.y + r.height / 2, 0, -45);
      control = 'touch joystick';
    } else await qa.holdKey('KeyW', 180);
    const moved = await qa.waitFor(
      (s) =>
        Math.hypot(
          s.game.playerPosition.x - worldBefore.game.playerPosition.x,
          s.game.playerPosition.z - worldBefore.game.playerPosition.z
        ) > 0.01,
      5000
    );
    const recoveryEnd = await qa.page.evaluate(() => ({ ...window.__factoryInputs }));
    qa.log('recovery-count-end', {
      start: recoveryStart,
      processing: processingCounts,
      end: recoveryEnd,
      worldControl: control,
    });
    qa.check('recovery-returns-to-world-control', moved.camera.name !== 'construction-view', {
      control,
      position: moved.game.playerPosition,
    });
    await qa.checkpoint('recovered-world-control');
    await ui.task('replicator', 'orders');
    await ui.panel.locator('[aria-label="Station power"]:visible').scrollIntoViewIfNeeded();
    await ui.capture('wired-station-power-capacity');
    await qa.activate(ui.panel.getByRole('button', { name: 'Repeat when idle', exact: true }));
    await ui.task('replicator', 'craft');
    await qa.activate(ui.panel.getByRole('button', { name: 'Craft Wire details', exact: true }));
    await qa.waitFor(
      (s) => s.production.units[id].stock.iron === 2 && s.production.units[id].progress > 0,
      180000
    );
    const reserved = await qa.state();
    const detail = qa.page.getByRole('dialog', { name: 'Craft Wire', exact: true });
    qa.check(
      'active-batch-reservation-explains-unavailable-buffer',
      reserved.production.units[id].stock.iron === 2 &&
        reserved.production.units[id].progress > 0 &&
        (await craft.isDisabled()) &&
        (await detail.innerText()).includes('2 in use'),
      reserved.production.units[id]
    );
    await ui.capture('active-batch-iron-in-use');
    await ui.task('replicator', 'orders');
    await qa.waitFor((s) => (s.production.completed.craft_wire ?? 0) >= 5, 180000);
    await ui.capture('repeat-buffer-exhausted');
    state = await qa.state();
    qa.check(
      'repeat-consumes-only-buffer',
      !state.production.units[id].stock.iron &&
        state.production.units[id].stock.wire === 15 &&
        !count(state, 'iron'),
      state.production.units[id]
    );
    await ui.task('replicator', 'craft');
    await qa.activate(ui.panel.getByRole('button', { name: 'Craft Wire details', exact: true }));
    await ui.capture('manual-empty-buffer-blocker');
    await ui.task('replicator', 'orders');
    qa.note(
      'Declared buildings, initial wire and 14 buffer Iron are prepared fixture setup. The nested guide and main Craft action each spend2 Iron; all remaining10 are returned through normal pack-stack controls for five automatic batches. No late grants or fresh-save strategy claim.'
    );
  },
  async afterReload(qa, before, after) {
    const id = qa.aliases.replicator;
    qa.check(
      'buffer-and-repeat-survive-reload',
      JSON.stringify(before.production.units[id].stock) ===
        JSON.stringify(after.production.units[id].stock) &&
        after.production.units[id].repeatRecipe === 'craft_wire',
      after.production.units[id]
    );
    const ui = await factoryUi(qa);
    await ui.task('replicator', 'orders');
    await ui.capture('repeat-reopened-after-reload');
  },
};
