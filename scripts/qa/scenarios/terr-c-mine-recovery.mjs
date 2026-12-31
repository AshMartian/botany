import path from 'node:path';
import { chooseOption } from '../ui-select.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';

export default {
  mode: 'fixture',
  terrain: 'flat',
  hypothesis:
    'A retained paid mine can cancel edits, recall its loaded robot, refund only unused lift parts and retire without losing material or cuts.',
  timeout: 480_000,
  async run(qa) {
    if (!qa.resumed) throw Error('Resume an actual terr-c-mine checkpoint with its prior report.');
    const { page, activate, aliases, state, check } = qa;
    const id = aliases.mine,
      inspector = page.getByTestId('building-inspector');
    const { captureUi, countUiClicks } = await uiAuditHelper();
    const info = {
      project: { metadata: { uiAudit: true } },
      outputPath: (name) => path.join(qa.out, name),
    };
    const capture = (name) => captureUi(page, info, name + '.png');
    const counter = await countUiClicks(page, qa.touch ? 'pointerup' : false);
    await qa.inspect('mine');
    const picker = inspector.getByRole('combobox', { name: 'Building task', exact: true });
    if (await picker.isVisible()) await chooseOption(picker, 'manage');
    else await activate(inspector.getByRole('tab', { name: 'Manage', exact: true }));
    const before = await state(),
      old = before.production.units[id];
    await activate(page.getByTestId('quarry-boundary'));
    await page.getByTestId('quarry-editor').waitFor();
    check(
      'active-mine-replan-prerequisite-visible',
      !(await page.getByTestId('start-quarry').isEnabled()),
      await page.getByTestId('quarry-editor').innerText()
    );
    const corner = page.getByRole('button', { name: 'Corner 1', exact: true });
    await corner.focus();
    await page.keyboard.press('ArrowUp');
    const outline = () =>
      page.evaluate(() =>
        JSON.stringify(
          document.querySelector('[data-testid="quarry-editor"]').__vueParentComponent.setupState
            .points
        )
      );
    const changed = await outline();
    const depth = page.getByTestId('mine-depth');
    await depth.focus();
    await depth.press('ControlOrMeta+A');
    await depth.press('Backspace');
    await depth.pressSequentially('80');
    await depth.press('ControlOrMeta+Z');
    check('depth-undo-does-not-change-polygon', changed === (await outline()));
    await capture('replan-blocked');
    await activate(page.getByRole('button', { name: 'Cancel quarry boundary', exact: true }));
    await page.getByTestId('mine-management').waitFor();
    check(
      'cancel-preserves-paid-plan',
      JSON.stringify((await state()).production.units[id].quarryPlan) ===
        JSON.stringify(old.quarryPlan)
    );
    await activate(
      page
        .getByTestId('mine-management')
        .locator('summary')
        .filter({ hasText: 'Material lift' })
        .first()
    );
    await activate(
      page
        .getByTestId('mine-management')
        .locator('summary')
        .filter({ hasText: 'Remove lift' })
        .first()
    );
    await activate(page.getByTestId('mine-remove-lift'));
    await page
      .getByTestId('terr-c-status')
      .getByText(/Return Terr-C home/)
      .waitFor();
    await capture('pinned-recovery-error');
    check('failed-removal-keeps-lift', !!(await state()).production.units[id].mine.lift);
    await activate(page.getByRole('button', { name: 'Dismiss message', exact: true }));
    await activate(inspector.getByTestId('drive-terr-c'));
    await activate(
      page.getByTestId('terr-c-control').getByRole('button', { name: 'Return home', exact: true })
    );
    await activate(page.getByTestId('terr-c-drive-off'));
    await qa.waitFor((s) => !s.production.units[id].terrC, 120_000);
    await page.getByTestId('mine-management').waitFor();
    const sectionCount = (await state()).production.units[id].mine.lift.sections;
    const metal = (s) =>
      s.inventory.filter((i) => i.id === 'iron').reduce((n, i) => n + i.quantity, 0);
    const packBefore = metal(await state());
    // Drive returns to the same Manage inspector and retains its disclosures.
    const material = page
      .getByTestId('mine-management')
      .locator('details')
      .filter({ has: page.locator('summary').filter({ hasText: 'Material lift' }) })
      .first();
    if ((await material.getAttribute('open')) === null)
      await activate(material.locator('summary').first());
    const removal = page.getByTestId('mine-remove-lift');
    if (!(await removal.isVisible()))
      await activate(
        page
          .getByTestId('mine-management')
          .locator('summary')
          .filter({ hasText: 'Remove lift' })
          .first()
      );
    await activate(removal);
    const removed = await qa.waitFor((s) => !s.production.units[id].mine.lift);
    check('refund-is-only-unused-sections', metal(removed) - packBefore === sectionCount * 2, {
      sectionCount,
      packBefore,
      after: metal(removed),
    });
    await page.waitForTimeout(700);
    await capture('lift-preview-after-removal');
    await activate(
      page
        .getByTestId('mine-management')
        .locator('summary')
        .filter({ hasText: 'Plan options' })
        .first()
    );
    await capture('retire-recovery');
    await activate(page.getByTestId('mine-retire'));
    const retired = await qa.waitFor((s) => !s.production.units[id].mine);
    check(
      'retire-keeps-terrain',
      retired.production.excavation.removedVolume >= before.production.excavation.removedVolume
    );
    check(
      'home-anchor-survives-recall-and-retire',
      JSON.stringify(retired.sites.find((s) => s.id === id).globalPosition) ===
        JSON.stringify(before.sites.find((s) => s.id === id).globalPosition)
    );
    await capture('retired');
    qa.log('recovery-inputs', {
      pointerActivations: await counter.count(),
      keyboard: 'Corner focus+ArrowUp; depth select/type/undo',
      scope: 'world inspection through plan retirement; no world undo claim',
    });
    await counter.stop();
    qa.note(
      'Continued an actual paid fixture checkpoint. No new funding or terrain preparation. Connected lines remain an explicit packing prerequisite.'
    );
  },
  async afterReload(qa, before, after) {
    qa.check('retired-plan-stays-retired', !after.production.units[qa.aliases.mine].mine);
    qa.check(
      'cuts-survive-retirement-reload',
      after.production.excavation.removedVolume === before.production.excavation.removedVolume
    );
  },
};
