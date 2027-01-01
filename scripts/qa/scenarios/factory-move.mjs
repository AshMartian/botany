export async function exerciseExpandedMove(qa, blockerName = 'power', commit = false) {
  const { page, aliases } = qa;
  const activate = qa.activate ?? ((control) => control.click());
  const ui = await qa.inspect('factory');
  await activate(page.getByTestId('building-inspector').getByRole('tab', { name: 'Manage', exact: true }));
  const before = await qa.state();
  await activate(ui.getByTestId('move-structure'));
  await ui.getByTestId('world-place').waitFor();
  for (let i = 0; i < 3; i++)
    await activate(ui.getByRole('button', { name: 'Zoom out', exact: true }));
  await activate(ui.getByRole('button', { name: 'Center on player', exact: true }));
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
    if (await page.evaluate(() => navigator.maxTouchPoints > 0))
      await page.touchscreen.tap(point.x, point.y);
    else await page.mouse.click(point.x, point.y);
  }
  const blocker = before.sites.find((s) => s.id === aliases[blockerName]);
  if (!blocker) throw Error('Missing declared Move blocker: ' + blockerName);
  await pickGround(blocker.position.x, blocker.position.z);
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
  if (commit) {
    const quote = await ui.locator('.move-quote').innerText();
    const fee = Number(quote.match(/(\d+)\s+Regolith/)?.[1]);
    const fill = Number(quote.match(/Fill\s*·\s*(\d+)/)?.[1] ?? 0);
    const returns = Number((await ui.locator('.supply-actions').allTextContents()).join(' ').match(/\+(\d+)\s+Regolith/)?.[1] ?? 0);
    const funds = await observedRegolith(qa);
    await activate(ui.getByTestId('world-place'));
    const after = await qa.waitFor((state) => {
      const old = before.sites.find((s) => s.id === aliases.factory);
      const next = state.sites.find((s) => s.id === aliases.factory);
      return next && Math.hypot(next.position.x - old.position.x, next.position.z - old.position.z) > 1;
    });
    await page.waitForFunction(() => !window.__colonyStores().get('building').isPlacementPending);
    const paid = await observedRegolith(qa);
    qa.check('move-matches-visible-regolith-quote', Number.isFinite(fee) && fee > 0 && paid.total - funds.total === returns - fee - fill,
      { quote, fee, fill, returns, before: funds, after: paid });
    const identity = (state) => {
      const unit = state.production.units[aliases.factory];
      return JSON.stringify({
        expanded: unit.expanded, stock: unit.stock, belts: unit.belts ?? [],
        bays: unit.bays.map((b) => b && ({ kind: b.kind, pose: b.pose ?? null, recipe: b.recipeId ?? '', batches: b.batches ?? 0, progress: b.progress ?? 0, received: b.received ?? {} })),
      });
    };
    qa.check('accepted-move-retains-factory-configuration', identity(before) === identity(after), { before: before.production.units[aliases.factory], after: after.production.units[aliases.factory] });
    await qa.checkpoint('accepted-expanded-move');
    const undo = ui.getByTestId('construction-undo');
    const available = await undo.count() > 0 && await undo.isEnabled();
    const label = available ? await undo.getAttribute('aria-label') : '';
    const targetMatches = await page.evaluate((id) => window.__colonyStores().get('building').undoStack.at(-1)?.after.id === id, aliases.factory);
    qa.log('world-move-history-availability', { undoAvailable: available, label, targetMatches });
    if (available && targetMatches) {
      const original = before.sites.find((s) => s.id === aliases.factory).position;
      const moved = after.sites.find((s) => s.id === aliases.factory).position;
      const blockedText = 'Terrain materials changed. Choose Move instead.';
      await activate(undo);
      await page.waitForFunction(({ id, original, blockedText }) => {
        const site = window.__colonyStores().get('building').placedBuildings.find((s) => s.id === id);
        return Math.hypot(site.position.x - original.x, site.position.z - original.z) < 0.01 || document.body.innerText.includes(blockedText);
      }, { id: aliases.factory, original, blockedText }, { timeout: 10000 });
      if (await page.getByText(blockedText, { exact: true }).isVisible()) {
        const unchanged = await qa.state();
        const fundsAfterUndo = await observedRegolith(qa);
        qa.check('terrain-move-undo-refuses-without-spending',
          Math.hypot(unchanged.sites.find((s) => s.id === aliases.factory).position.x - moved.x, unchanged.sites.find((s) => s.id === aliases.factory).position.z - moved.z) < 0.01 &&
          identity(unchanged) === identity(after) && fundsAfterUndo.total === paid.total,
          { message: blockedText, before: paid, after: fundsAfterUndo });
        qa.note('World undo refused this terrain-changing Move with its existing Choose Move remedy. No successful undo/redo is claimed for this command.');
        await qa.checkpoint('terrain-move-undo-blocked');
      } else {
        await activate(ui.getByTestId('construction-redo'));
        const redone = await qa.waitFor((state) => {
          const pose = state.sites.find((s) => s.id === aliases.factory).position;
          return Math.hypot(pose.x - moved.x, pose.z - moved.z) < 0.01;
        });
        qa.check('accepted-move-undo-redo-retains-configuration', identity(before) === identity(redone), true);
      }
    } else qa.note('World Move undo was unavailable for this target; preview cancel and an accepted Move are verified separately.');
    return;
  }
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


export async function observedRegolith(qa) {
  const state = await qa.state();
  const pack = state.inventory.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0);
  const ground = await qa.page.evaluate(() => {
    const drops = new Map();
    for (const mesh of window.scene.meshes) {
      const m = mesh.metadata;
      if (m?.isWorldDrop && m.itemType === 'regolith') drops.set(m.dropId, m.quantity);
    }
    return [...drops.values()].reduce((n, q) => n + q, 0);
  });
  return { pack, ground, total: pack + ground };
}
