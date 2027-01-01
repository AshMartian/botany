import { chooseOption } from '../ui-select.mjs';

export default {
  mode: 'fixture',
  timeout: 300000,
  hypothesis: 'Six paid assembly cells with 18 belts stay readable as one maintenance-kit stream, reveal only immediate connections and produce a kit.',
  location: { latitude: 16.875, longitude: -106.875 },
  inventory: { iron: 64, wire: 64, silicon_wafer: 6 },
  layout: [
    { name: 'factory', blueprint: 'industrial_factory_01', x: 0, z: 18 },
    { name: 'power', blueprint: 'wind_turbine_01', x: 0, z: -2 },
  ],
  async run(qa) {
    const {page, aliases} = qa;
    await qa.view('overview');
    const ui = await qa.world();
    await qa.tool('Wire');
    for (const id of [aliases.power, aliases.factory]) {
      const pin = ui.locator('[data-pin=' + JSON.stringify(id) + ']');
      await pin.focus(); await pin.click();
    }
    await ui.getByTestId('world-connect').click();
    await qa.inspect('factory');
    await page.getByTestId('factory-floor-toggle').click();
    for (let i = 0; i < 6; i++) {
      await page.getByTestId('factory-bay-' + i).click();
      await page.getByTestId('factory-kind-assembler').click();
      await page.getByTestId('factory-install').click();
      await qa.waitFor(s => s.production.units[aliases.factory]?.bays?.[i]?.kind === 'assembler');
      await chooseOption(page.getByTestId('factory-recipe'), 'craft_maintenance_kit');
      await page.getByTestId('factory-order').click();
      await qa.waitFor(s => s.production.units[aliases.factory].bays[i].recipeId === 'craft_maintenance_kit');
    }
    let count = 0;
    for (let i = 0; i < 6; i++) {
      for (const [from,to,item] of [[-1,i,'iron'],[-1,i,'wire'],[i,-1,'maintenance_kit']]) {
        await chooseOption(page.getByTestId('factory-belt-from'), from);
        await chooseOption(page.getByTestId('factory-belt-to'), to);
        await chooseOption(page.getByTestId('factory-belt-item'), item);
        await page.getByTestId('factory-connect').click();
        count++;
        await qa.waitFor(s => (s.production.units[aliases.factory].belts?.length ?? 0) === count);
      }
    }
    const installed = await qa.state();
    qa.check('six-cells-eighteen-paid-belts', installed.production.units[aliases.factory].belts.length === 18, installed.production.units[aliases.factory]);
    await page.getByTestId('factory-load-iron').click();
    await page.getByTestId('factory-load-wire').click();
    await ui.getByTestId('open-factory-routing').click();
    await page.mouse.move(2,200); await page.waitForTimeout(300);
    qa.check('busy-default-no-labels', await ui.locator('[data-floor-port]').count() === 0 && await ui.locator('[data-floor-belt]').count() === 0, true);
    qa.check('one-product-six-steps', await page.getByTestId('factory-streams').locator('.stream').count() === 1 && await page.getByTestId('factory-streams').locator('ol li').count() === 6, await page.getByTestId('factory-streams').textContent());
    await qa.checkpoint('busy-default');
    await ui.locator('[data-machine-hit="3"]').hover();
    qa.check('busy-immediate-only', await ui.locator('[data-floor-port]').count() === 2 && await ui.locator('[data-floor-belt]').count() === 3, {ports: await ui.locator('[data-floor-port]').count(), belts: await ui.locator('[data-floor-belt]').count()});
    await qa.checkpoint('busy-immediate');
    await page.mouse.move(2,200); await page.waitForTimeout(300);
    await page.setViewportSize({width:844,height:390});
    await qa.checkpoint('busy-landscape');
    await page.setViewportSize({width:390,height:844});
    await qa.checkpoint('busy-portrait');
    await page.setViewportSize({width:1280,height:800});
    await page.keyboard.press('Escape');
    await qa.walk();
    const finished = await qa.waitFor(s => (s.production.units[aliases.factory].stock.maintenance_kit ?? 0) >= 1, 100000);
    qa.check('busy-real-time-kit', finished.production.units[aliases.factory].stock.maintenance_kit >= 1, finished.production.units[aliases.factory]);
    await qa.inspect('factory');
    await page.getByTestId('factory-bay-0').click();
    await page.getByTestId('factory-collect-maintenance_kit').click();
    await qa.waitFor(s => (s.production.units[aliases.factory].stock.maintenance_kit ?? 0) === 0);
    await qa.checkpoint('busy-collected');
  },
  async afterReload(qa,before,after) {
    const unit = after.production.units[qa.aliases.factory];
    qa.check('busy-routes-reload', unit.bays.filter(Boolean).length === 6 && unit.belts.length === 18 && (unit.stock.maintenance_kit ?? 0) === 0, unit);
    await qa.inspect('factory');
    await qa.page.getByTestId('open-factory-routing').click();
    await qa.checkpoint('busy-reloaded');
  },
};
