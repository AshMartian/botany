export default {
  mode: 'fixture',
  hypothesis:
    'The busy factory keeps whole status words and six visible machine bodies at desktop, landscape and portrait widths.',
  async run(qa) {
    const { page } = qa;
    const ui = await qa.inspect('factory');
    await ui.getByTestId('open-factory-routing').click();
    for (const [name, width, height] of [
      ['desktop', 1280, 800],
      ['landscape', 844, 390],
      ['portrait', 390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      const words = await page
        .getByTestId('factory-streams')
        .locator('li button > small')
        .evaluateAll((elements) =>
          elements.flatMap((el) => {
            const node = el.firstChild;
            if (!node || node.nodeType !== Node.TEXT_NODE) return [];
            return [...node.textContent.matchAll(/\S+/g)].map((match) => {
              const range = document.createRange();
              range.setStart(node, match.index);
              range.setEnd(node, match.index + match[0].length);
              return { word: match[0], lines: range.getClientRects().length };
            });
          })
        );
      qa.check(
        name + '-whole-status-words',
        words.length > 0 && words.every((word) => word.lines === 1),
        words
      );
      await qa.checkpoint('busy-' + name);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    const bodies = await page.evaluate(() => [
      ...new Set(
        window.scene.meshes
          .filter(
            (m) =>
              m.metadata?.factoryBay !== undefined &&
              m.isVisible &&
              m.isEnabled() &&
              m.getTotalVertices() > 0
          )
          .map((m) => m.metadata.factoryBay)
      ),
    ]);
    qa.check('all-six-bodies-visible', bodies.length === 6, bodies);
    await ui.locator('[data-machine-hit="3"]').hover();
    qa.check(
      'only-immediate-callouts',
      (await ui.locator('[data-floor-port]').count()) === 2 &&
        (await ui.locator('[data-floor-belt]').count()) === 3,
      true
    );
    await qa.checkpoint('busy-immediate');
  },
  async afterReload(qa, before, after) {
    qa.check(
      'busy-layout-preserved',
      after.production.units[qa.aliases.factory].belts.length === 18,
      true
    );
  },
};
