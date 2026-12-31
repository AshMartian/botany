import { build } from 'esbuild';
export async function settlePlayerSave(qa) {
  const result = await build({
      entryPoints: ['src/models/terrain/PlanetTopology.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
    }),
    { PLANET_WIDTH, PLANET_HEIGHT } = await import(
      'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64')
    );
  const samples = [];
  let last,
    stable = 0;
  for (let n = 0; n < 60 && stable < 3; n++) {
    const sample = await qa.page.evaluate(() => {
      const stores = window.__colonyStores(),
        p = stores.get('player'),
        self = p.selfPlayer ?? p.getPlayer(p.selfPlayerId);
      return {
        geographic: window.__colonyGeographic(window.__GAME_DEBUG__.getState().playerPosition),
        move: JSON.parse(JSON.stringify(self.move)),
        worldBuild: !!stores.get('building').worldBuild,
        // This Pinia reader exposes only the worker-hydrated or committed
        // normalized position. The legacy localStorage entry is a backup.
        saved: { position: p.getPlayerGlobalPosition() },
      };
    });
    const saved = sample.saved?.position;
    sample.saveGap = saved
      ? Math.hypot(
          saved.x * PLANET_WIDTH - sample.geographic.x,
          saved.z * PLANET_HEIGHT - sample.geographic.z
        )
      : Infinity;
    const flags = sample.move.forward;
    sample.idle =
      !flags.front &&
      !flags.back &&
      !flags.left &&
      !flags.right &&
      !flags.isMoving &&
      sample.move.speed === 0 &&
      sample.move.rollSpeed === 0 &&
      !sample.worldBuild;
    sample.footDelta = last
      ? Math.hypot(sample.geographic.x - last.geographic.x, sample.geographic.z - last.geographic.z)
      : Infinity;
    stable = sample.idle && sample.saveGap < 0.001 && sample.footDelta < 0.001 ? stable + 1 : 0;
    samples.push({ n, stable, ...sample });
    qa.log('natural-player-save-wait', { n, stable, ...sample });
    last = sample;
    if (stable < 3) await qa.page.waitForTimeout(250);
  }
  qa.check('natural-player-save-converged', stable >= 3, {
    samples,
    dimensions: { PLANET_WIDTH, PLANET_HEIGHT },
  });
}
import { createHash } from 'node:crypto';
export async function actualEntry(qa, label) {
  const src = await qa.page.locator('script[type="module"][src]').first().getAttribute('src'),
    url = new URL(src, qa.page.url()).href,
    response = await qa.page.context().request.get(url);
  if (!response.ok()) throw Error('Cannot read actual loaded module entry ' + response.status());
  const body = await response.body(),
    metadata = await (
      await qa.page.context().request.get(new URL('/build-info.json', qa.page.url()).href)
    ).json();
  qa.log(label, {
    documentUrl: qa.page.url(),
    moduleSrc: src,
    moduleUrl: url,
    sha256: createHash('sha256').update(body).digest('hex'),
    bytes: body.length,
    metadata,
    actualViewport: qa.page.viewportSize(),
  });
}
export async function nativeReady(qa) {
  await qa.page.waitForFunction(
    () => {
      const d = window.terrainManager?.debugStatus?.();
      return (
        d &&
        d.loadingChunks === 0 &&
        d.fullyLoadedChunks >= 9 &&
        window.scene?.isReady() &&
        !window.__GAME_DEBUG__.getState().isWorldLoading
      );
    },
    null,
    { timeout: 45000 }
  );
  qa.log(
    'native-neighborhood-ready',
    await qa.page.evaluate(() => ({
      ...window.terrainManager.debugStatus(),
      sceneReady: window.scene.isReady(),
    }))
  );
}

// Continuations never create a second fixture or silently replay depleted work.
export function requireContinuation(options) {
  if (!options.resume || !options['prior-report'])
    throw Error('Requires exact --resume and --prior-report');
}
export function reloadVerifier(options = {}) {
  return async function (qa, before, after) {
    await actualEntry(qa, 'actual-entry-after-reload');
    await nativeReady(qa);
    after = await qa.state();
    qa.check(
      'complete-paused-production-state',
      JSON.stringify(before.production) === JSON.stringify(after.production),
      { before: before.production, after: after.production }
    );
    qa.check(
      'collected-pack-reloads-exactly',
      JSON.stringify(before.inventory) === JSON.stringify(after.inventory),
      { before: before.inventory, after: after.inventory }
    );
    const anchors = (s) =>
      s.sites
        .map(
          ({
            id,
            blueprintId,
            globalPosition,
            rotation,
            foundation,
            foundationId,
            foundationPlan,
            surfaceFrameVersion,
            anchorVersion,
          }) => ({
            id,
            blueprintId,
            globalPosition,
            rotation,
            foundation,
            foundationId,
            foundationPlan,
            surfaceFrameVersion,
            anchorVersion,
          })
        )
        .sort((a, b) => a.id.localeCompare(b.id));
    qa.check(
      'all-durable-anchors-and-foundations',
      JSON.stringify(anchors(before)) === JSON.stringify(anchors(after)),
      { before: anchors(before), after: anchors(after) }
    );
    qa.check(
      'on-foot-location-restored',
      Math.hypot(
        before.geographicPlayer.x - after.geographicPlayer.x,
        before.geographicPlayer.z - after.geographicPlayer.z
      ) < 0.001,
      { before: before.geographicPlayer, after: after.geographicPlayer }
    );
    if (options['material-only'] === 'true') return;
    const { page, activate: a } = qa,
      panel = page.getByTestId('building-inspector'),
      ui = await qa.world();
    if (await panel.isVisible())
      await a(panel.getByRole('button', { name: 'Close building inspector', exact: true }));
    await a(ui.getByRole('button', { name: 'Manage', exact: true }));
    const pin = ui.locator('[data-pin=' + JSON.stringify(qa.aliases.processor) + ']');
    for (let n = 0; n < 12; n++) {
      try {
        await pin.focus({ timeout: 500 });
        await pin.click({ trial: true, timeout: 500 });
        break;
      } catch {
        await a(ui.getByRole('button', { name: 'Zoom out', exact: true }));
      }
    }
    await a(pin);
    await panel.waitFor({ state: 'visible' });
    const bounds = await panel.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        inside: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    qa.check('reloaded-inspector-whole', bounds.inside && bounds.overflow <= 1, bounds);
    await qa.checkpoint('reloaded-pending-order-inspector');
  };
}

export async function connectionQuote(qa, ui, kind, from, to) {
  const value = (label) =>
    ui.getByRole('combobox', { name: label, exact: true }).getAttribute('data-value');
  qa.check(
    'draft-endpoints-before-payment',
    (await value('Line source')) === from && (await value('Line destination')) === to,
    {
      kind,
      from,
      to,
      source: await value('Line source'),
      destination: await value('Line destination'),
    }
  );
  const costs = await ui
    .getByTestId('line-materials')
    .locator('[data-material]')
    .evaluateAll((rows) =>
      rows.map((row) => ({ id: row.dataset.material, text: row.querySelector('b').innerText }))
    );
  const cost = Object.fromEntries(
    costs.map(({ id, text }) => [id, Number(text.match(/\/(\d+)/)?.[1])])
  );
  qa.check(
    'connection-quote-positive',
    Object.keys(cost).length > 0 && Object.values(cost).every((n) => n > 0),
    { costs, cost }
  );
  return { kind, from, to, cost, before: await qa.state() };
}
export async function verifyConnectionPayment(qa, payment) {
  const { kind, from, to, cost, before } = payment;
  const after = await qa.waitFor((s) =>
    (s.production.lines ?? []).some((l) => l.kind === kind && l.from === from && l.to === to)
  );
  const old = before.production.lines ?? [],
    lines = after.production.lines ?? [],
    added = lines.filter((l) => !old.some((o) => o.id === l.id));
  const pack = (s, id) =>
    s.inventory.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
  qa.check(
    'persisted-paid-endpoints',
    added.length === 1 &&
      added[0].kind === kind &&
      added[0].from === from &&
      added[0].to === to &&
      old.every((l) => lines.some((n) => n.id === l.id)),
    { kind, from, to, added, oldLineIDs: old.map((l) => l.id) }
  );
  qa.check(
    'previous-paid-configuration-unchanged',
    JSON.stringify(paidLineConfig(old)) ===
      JSON.stringify(paidLineConfig(lines.filter((l) => old.some((o) => o.id === l.id)))),
    { before: paidLineConfig(old), after: paidLineConfig(lines) }
  );
  qa.check(
    'connection-debited-once',
    Object.entries(cost).every(([id, n]) => pack(before, id) - pack(after, id) === n),
    { cost, before: before.inventory, after: after.inventory }
  );
}

// Runtime progress/direction observations are not paid configuration. Every durable line field is explicit.
export function paidLineConfig(lines = []) {
  return lines.map(
    ({
      id,
      kind,
      from,
      to,
      bends,
      fromPort,
      toPort,
      item,
      auto,
      reserve,
      fast,
      sections,
      surveyLength,
      paidSections,
      inheritedRise,
      paused,
      split,
      gasDirection,
    }) => ({
      id,
      kind,
      from,
      to,
      bends,
      fromPort,
      toPort,
      item,
      auto,
      reserve,
      fast,
      sections,
      surveyLength,
      paidSections,
      inheritedRise,
      paused,
      split,
      gasDirection,
    })
  );
}
