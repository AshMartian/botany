export default {
  mode: 'fixture',
  timeout: 180000,
  hypothesis:
    'Real taps expose a selected factory route while its task name, layout icon and toolbar remain visible at phone widths.',
  async run(qa) {
    const { page } = qa;
    const ui = await qa.inspect('factory');
    await ui.getByTestId('open-factory-routing').tap();
    const streams = page.getByTestId('factory-streams');
    await streams.locator('details summary').first().tap();
    await streams.locator('.route').first().tap();
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const picker = page.getByRole('combobox', { name: 'Factory task', exact: true });
      const reading = await picker.locator('.select-copy').evaluate((el) => ({
        text: el.textContent,
        width: el.clientWidth,
        needed: el.scrollWidth,
        display: getComputedStyle(el).display,
      }));
      qa.check(
        'selected-task-visible-' + width,
        reading.text.includes('Production streams') &&
          reading.width > 100 &&
          reading.needed <= reading.width + 1,
        reading
      );
      const bar = await ui.locator('.primary-toolbar').evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, viewport: innerWidth, height: r.height };
      });
      qa.check('toolbar-fits-' + width, bar.left >= 0 && bar.right <= width + 1, bar);
      qa.check(
        'layout-icon-visible-' + width,
        await ui.getByTestId('open-factory-routing').locator('svg').isVisible(),
        true
      );
      await qa.checkpoint('selected-route-touch-' + width);
    }
    await page
      .getByTestId('factory-routing')
      .getByRole('button', { name: 'New belt', exact: true })
      .tap();
    await qa.checkpoint('route-selection-cleared');
    await ui.getByTestId('open-factory-routing').tap();
    await page.getByTestId('factory-routing').waitFor({ state: 'hidden' });
    await ui.getByTestId('open-factory-routing').tap();
    await page.getByTestId('factory-routing').waitFor();
    qa.check('touch-close-and-reopen', true, true);
  },
  async afterReload(qa, before, after) {
    qa.check(
      'touch-retake-preserves-floor',
      after.production.units[qa.aliases.factory].expanded === 2 &&
        after.production.units[qa.aliases.factory].belts.length === 1,
      true
    );
  },
};
