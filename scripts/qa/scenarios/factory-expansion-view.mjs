import { chooseOption } from '../ui-select.mjs';
export default {
  mode: 'fixture',
  hypothesis:
    'Adding a third paid section while editing reframes the growing factory and makes a new outer machine visible.',
  async run(qa) {
    const { page, aliases } = qa;
    const ui = await qa.inspect('factory');
    await ui.getByTestId('open-factory-routing').click();
    await chooseOption(page.getByRole('combobox', { name: 'Factory task', exact: true }), 'layout');
    const before = await qa.state();
    const center = before.sites.find((s) => s.id === aliases.factory).position;
    const distance = (s) =>
      Math.hypot(
        s.camera.position.x - center.x,
        s.camera.position.y - center.y,
        s.camera.position.z - center.z
      );
    await page.getByTestId('factory-expand').click();
    const after = await qa.waitFor(
      (s) =>
        s.production.units[aliases.factory].expanded === 3 && distance(s) > distance(before) + 3
    );
    qa.check('third-section-reframes', after.production.units[aliases.factory].bays.length === 24, {
      before: before.camera,
      after: after.camera,
    });
    await page.getByTestId('factory-bay-16').click();
    await page.getByTestId('factory-kind-mill').click();
    await page.getByTestId('factory-install').click();
    await qa.waitFor((s) => s.production.units[aliases.factory].bays[16]?.kind === 'mill');
    await page.waitForFunction(() =>
      window.scene.meshes.some((m) => m.metadata?.factoryBay === 16 && m.isVisible && m.isEnabled())
    );
    qa.check('third-section-machine-visible', true, true);
    await qa.checkpoint('third-section-machine');
    await chooseOption(
      page.getByRole('combobox', { name: 'Factory task', exact: true }),
      'streams'
    );
    await ui.locator('[data-machine-hit="16"]').hover();
    await qa.checkpoint('third-section-hover');
  },
  async afterReload(qa, before, after) {
    const unit = after.production.units[qa.aliases.factory];
    qa.check(
      'third-section-reloads',
      unit.expanded === 3 && unit.bays.length === 24 && unit.bays[16]?.kind === 'mill',
      unit
    );
  },
};
