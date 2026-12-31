export default {
  mode: 'fixture',
  timeout: 300000,
  hypothesis: 'A blocked paid six-cell, 18-belt line recovers through normal power/input controls, keeps all machine bodies visible and reveals only immediate connections.',
  async run(qa) {
    const {page, aliases} = qa;
    const ui = await qa.inspect('factory');
    if (!(await page.getByTestId('factory-floor').isVisible())) await page.getByTestId('factory-floor-toggle').click();
    for (let i=1;i<6;i++) {
      await page.getByTestId('factory-bay-'+i).click();
      await page.getByTestId('factory-power').click();
      await qa.waitFor(s => s.production.units[aliases.factory].bays[i].off === true);
      for (const [from,to,item] of [[-1,i,'iron'],[-1,i,'wire'],[i,-1,'maintenance_kit']]) {
        await page.getByTestId(`factory-belt-power-${from}-${to}-${item}`).click();
        await qa.waitFor(s => s.production.units[aliases.factory].belts.find(b => b.from === from && b.to === to && b.item === item).off === true);
      }
    }
    await page.getByTestId('factory-bay-0').click();
    for (const item of ['iron','wire']) {
      const load=page.getByTestId('factory-load-'+item);
      if (await load.isVisible() && await load.isEnabled()) await load.click();
    }
    await ui.getByTestId('open-factory-routing').click();
    await page.mouse.move(2,200); await page.waitForTimeout(300);
    qa.check('busy-no-resting-callouts', await ui.locator('[data-floor-port]').count() === 0 && await ui.locator('[data-floor-belt]').count() === 0, true);
    qa.check('busy-product-list', await page.getByTestId('factory-streams').locator('.stream').count() === 1 && await page.getByTestId('factory-streams').locator('ol li').count() === 6, await page.getByTestId('factory-streams').textContent());
    const bodies = await page.evaluate(() => [...new Set(window.scene.meshes.filter(m => m.metadata?.factoryBay !== undefined && m.isVisible && m.isEnabled() && m.getTotalVertices() > 0).map(m => m.metadata.factoryBay))]);
    qa.check('six-physical-machine-bodies', bodies.length === 6, bodies);
    await qa.checkpoint('busy-default');
    await ui.locator('[data-machine-hit="3"]').hover();
    qa.check('busy-one-hop-only', await ui.locator('[data-floor-port]').count() === 2 && await ui.locator('[data-floor-belt]').count() === 3, {ports:await ui.locator('[data-floor-port]').count(),belts:await ui.locator('[data-floor-belt]').count()});
    await qa.checkpoint('busy-immediate');
    await page.mouse.move(2,200); await page.waitForTimeout(300);
    await page.setViewportSize({width:844,height:390}); await qa.checkpoint('busy-landscape');
    await page.setViewportSize({width:390,height:844}); await qa.checkpoint('busy-portrait');
    await page.setViewportSize({width:1280,height:800});
    await page.keyboard.press('Escape');
    await qa.walk();
    const finished = await qa.waitFor(s => (s.production.units[aliases.factory].stock.maintenance_kit ?? 0) >= 1, 150000);
    qa.check('power-and-input-recovery-delivers-kit', finished.production.units[aliases.factory].stock.maintenance_kit >= 1, finished.production.units[aliases.factory]);
    await qa.inspect('factory');
    await page.getByTestId('factory-bay-0').click();
    await page.getByTestId('factory-collect-maintenance_kit').click();
    await qa.waitFor(s => (s.production.units[aliases.factory].stock.maintenance_kit ?? 0) === 0);
    await qa.checkpoint('busy-collected');
    qa.note('Continuation of the failed funded fixture. No save edits or new grants. Paused five cells and their fifteen belts, loaded missing inputs, then used real-time production and collection.');
  },
  async afterReload(qa,before,after) {
    const unit=after.production.units[qa.aliases.factory];
    qa.check('busy-recovery-reloads', unit.belts.length === 18 && unit.bays.filter(b=>b?.off).length === 5 && (unit.stock.maintenance_kit ?? 0) === 0, unit);
    await qa.inspect('factory');
    await qa.page.getByTestId('open-factory-routing').click();
    await qa.checkpoint('busy-reloaded');
  },
};
