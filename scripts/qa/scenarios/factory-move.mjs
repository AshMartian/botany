export async function exerciseExpandedMove(qa) {
  const { page, aliases } = qa;
  const ui = await qa.inspect('factory');
  await page
    .getByTestId('building-inspector')
    .getByRole('tab', { name: 'Manage', exact: true })
    .click();
  const before = await qa.state();
  await ui.getByTestId('move-structure').click();
  await ui.getByTestId('world-place').waitFor();
  for (let i = 0; i < 3; i++)
    await ui.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await ui.getByRole('button', { name: 'Center on player', exact: true }).click();
  const preview = await page.evaluate(() => {
    const b = window.__colonyStores().get('building');
    const source = b.moveSource();
    const bp = b.availableBlueprints.find(
      (bp) => bp.id === (b.selectedBlueprintId ?? source?.blueprintId)
    );
    const configured = b.configuredBlueprint(bp);
    return { shape: configured.foundationFootprint, expanded: configured.previewFactoryExpansion };
  });
  qa.check(
    'move-preview-uses-expanded-floor',
    preview.expanded === 2 && Math.abs(preview.shape.width - 20.8) < 0.01,
    preview
  );
  async function pickGround(x, z) {
    const point = await page.evaluate(
      ({ x, z }) => {
        const scene = window.scene,
          camera = scene.activeCamera,
          V = camera.position.constructor,
          M = scene.getTransformMatrix().constructor;
        const y = window.terrainManager.sampleHeightAtEngine(x, z)?.y;
        const p = V.Project(
          new V(x, y, z),
          M.Identity(),
          scene.getTransformMatrix(),
          camera.viewport.toGlobal(innerWidth, innerHeight)
        );
        return { x: p.x, y: p.y };
      },
      { x, z }
    );
    await page.mouse.click(point.x, point.y);
  }
  const power = before.sites.find((s) => s.id === aliases.power);
  await pickGround(power.position.x, power.position.z);
  await page.waitForTimeout(300);
  qa.check('move-rejects-occupied-space', await ui.getByTestId('world-place').isDisabled(), true);
  await qa.checkpoint('move-invalid');
  const player = before.game.playerPosition;
  await pickGround(player.x + 13.4, player.z);
  await page.waitForFunction(
    () => {
      const b = window.__colonyStores().get('building');
      return b.canPlace || b.canPlan;
    },
    null,
    { timeout: 10000 }
  );
  qa.check('move-valid-preview', true, true);
  await qa.checkpoint('move-valid-preview');
  await page.keyboard.press('Escape');
  const after = await qa.state();
  const pack = (s, id) =>
    s.inventory.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
  qa.check(
    'move-cancel-preserves-factory',
    JSON.stringify(before.sites.find((s) => s.id === aliases.factory)) ===
      JSON.stringify(after.sites.find((s) => s.id === aliases.factory)) &&
      pack(before, 'regolith') === pack(after, 'regolith'),
    { before: before.sites, after: after.sites }
  );
}
export default {
  mode: 'fixture',
  hypothesis:
    'An expanded rotated factory previews its full footprint, rejects an invalid target, offers a valid target and cancels without spending or moving the original.',
  run: exerciseExpandedMove,
  async afterReload(qa, before, after) {
    const id = qa.aliases.factory;
    qa.check(
      'cancelled-expanded-move-reloads',
      after.production.units[id].expanded === 2 &&
        JSON.stringify(before.sites.find((s) => s.id === id)) ===
          JSON.stringify(after.sites.find((s) => s.id === id)),
      after.production.units[id]
    );
  },
};
