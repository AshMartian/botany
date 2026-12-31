/** Ordinary atlas controls with read-only projection/picking observations. */
export const ATLAS_GLOBE_LABEL =
  'Mars globe. Drag to orbit, scroll to zoom, click to select a destination.';
export function pickPolarDestination(samples, frame, height = 9216) {
  const target = frame === 'north' ? 256 : frame === 'south' ? height - 256 : height / 2;
  return (
    samples
      .filter((s) => s.frame === frame)
      .sort(
        (a, b) =>
          Math.abs(a.point.z - target) - Math.abs(b.point.z - target) ||
          Math.abs(a.x - 0.5) - Math.abs(b.x - 0.5)
      )[0] ?? null
  );
}
export async function readAtlasProjection(page, frame) {
  return page.evaluate(async (frame) => {
    const canvas = document.querySelector('.orbital-map canvas.planet-canvas');
    const { fromGlobe } = await import('/src/models/navigation/AtlasCoordinates.ts'),
      { chartAt, PLANET_HEIGHT } = await import('/src/models/terrain/PlanetTopology.ts');
    const engine = window.scene
        .getEngine()
        .constructor.Instances.find((e) => e.getRenderingCanvas() === canvas),
      scene = engine?.scenes.find((s) => !s.isDisposed && s.getMeshByName('atlasMars'));
    if (!scene?.activeCamera) return { samples: [], reason: 'Atlas scene is not ready' };
    const camera = scene.activeCamera,
      globe = scene.getMeshByName('atlasMars');
    camera.getViewMatrix(true);
    const samples = [];
    for (let row = 0; row < 13; row++)
      for (let column = 0; column < 13; column++) {
        const x = 0.05 + (column * 0.9) / 12,
          y = 0.05 + (row * 0.9) / 12;
        const pick = scene.pick(
          x * engine.getRenderWidth() * engine.getHardwareScalingLevel(),
          y * engine.getRenderHeight() * engine.getHardwareScalingLevel(),
          (mesh) => mesh === globe,
          false,
          camera
        );
        if (!pick?.hit || !pick.pickedPoint) continue;
        const point = fromGlobe(pick.pickedPoint);
        samples.push({ x, y, point, frame: chartAt(point) });
      }
    return {
      samples,
      beta: camera.beta,
      radius: camera.radius,
      height: PLANET_HEIGHT,
      requestedFrame: frame,
    };
  }, frame);
}
export async function readAtlasSelectedFrame(page) {
  const text = await page.locator('.orbital-map .coords').innerText();
  const match = text.match(/(-?[\d.]+),\s*(-?[\d.]+)\s*$/);
  if (!match) throw Error('Cannot read actual atlas destination coordinates: ' + text);
  const point = { x: Number(match[1]), z: Number(match[2]) };
  const frame = await page.evaluate(
    async (point) => (await import('/src/models/terrain/PlanetTopology.ts')).chartAt(point),
    point
  );
  return { point, frame, text };
}
/** Selects through actual pointer input. No renderer method changes a destination
 * or camera: projected sphere picks only tell us which visible pixel to click. */
export async function chooseAtlasDestination(
  page,
  frame,
  { siteId, log = () => {}, maxAttempts = 24 } = {}
) {
  const map = page.locator('.orbital-map');
  if (!(await map.isVisible())) {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyM');
  }
  await map.waitFor({ state: 'visible' });
  if (siteId) {
    const index = await page.evaluate(
      async (id) =>
        (await import('/src/stores/buildingStore.ts'))
          .useBuildingStore()
          .placedBuildings.findIndex((site) => site.id === id),
      siteId
    );
    if (index < 0) throw Error('Missing paid return site ' + siteId);
    const button = map.locator('.site-list button').nth(index);
    await button.scrollIntoViewIfNeeded();
    await button.click();
    const selected = await readAtlasSelectedFrame(page);
    if (selected.frame !== frame)
      throw Error(
        'Paid return site is not on expected ' + frame + ' chart: ' + JSON.stringify(selected)
      );
    return { ...selected, method: 'ordinary-built-site-click', siteId };
  }
  for (let i = 0; i < 12 && (await map.getAttribute('data-view')) !== 'planet'; i++) {
    await page.getByRole('button', { name: 'Zoom out on surface', exact: true }).click();
    await page.waitForTimeout(350);
  }
  await page.locator('.orbital-map[data-view="planet"][data-transitioning="false"]').waitFor();
  const canvas = page.getByLabel(ATLAS_GLOBE_LABEL, { exact: true });
  let gain,
    calibrationSign = 1;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const observation = await readAtlasProjection(page, frame),
      candidate = pickPolarDestination(observation.samples, frame, observation.height);
    const rect = await canvas.boundingBox();
    if (!rect) throw Error('Atlas globe has no visible pointer surface');
    if (candidate) {
      await canvas.click({
        position: { x: rect.width * candidate.x, y: rect.height * candidate.y },
      });
      await page.waitForTimeout(200);
      const selected = await readAtlasSelectedFrame(page);
      if (selected.frame === frame) {
        log('polar-atlas-destination-selected', { frame, attempt, candidate, selected });
        return { ...selected, method: 'ordinary-projected-globe-click', candidate };
      }
    }
    if (!Number.isFinite(observation.beta) || !Number.isFinite(observation.radius)) {
      await page.waitForTimeout(250);
      continue;
    }
    if (observation.radius < 5) {
      await page.mouse.move(rect.x + rect.width * 0.5, rect.y + rect.height * 0.5);
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(450);
      continue;
    }
    const target = frame === 'north' ? 0.12 : frame === 'south' ? Math.PI - 0.12 : Math.PI / 2;
    const pixels = gain
      ? Math.max(
          -rect.height * 0.5,
          Math.min(rect.height * 0.5, (target - observation.beta) / gain)
        )
      : calibrationSign * rect.height * 0.15;
    const start = { x: rect.x + rect.width * 0.5, y: rect.y + rect.height * 0.5 };
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x, start.y + pixels, { steps: 18 });
    await page.mouse.up();
    await page.waitForTimeout(450);
    const after = await readAtlasProjection(page, frame),
      delta = after.beta - observation.beta;
    if (Number.isFinite(delta) && Math.abs(delta) > 0.003) gain = delta / pixels;
    else {
      gain = undefined;
      calibrationSign *= -1;
    }
    log('polar-atlas-ordinary-orbit', {
      attempt,
      frame,
      betaBefore: observation.beta,
      betaAfter: after.beta,
      pixels,
    });
  }
  throw Error('Could not select ' + frame + ' through bounded ordinary globe controls');
}
export async function waitPolarNativeTerrain(page) {
  await page.waitForFunction(
    () => {
      const foot = window.scene?.meshes.find((mesh) => mesh.name.startsWith('playerFoot_'));
      if (!foot || !window.terrainManager) return false;
      return [-48, 0, 48].every((dx) =>
        [-48, 0, 48].every((dz) =>
          Number.isFinite(
            window.terrainManager.sampleHeightAtEngine(foot.position.x + dx, foot.position.z + dz)
              ?.y
          )
        )
      );
    },
    null,
    { timeout: 90000 }
  );
}
export async function trustedAtlasTransfer(api, selection) {
  const { page, waitState } = api;
  const before = await page.evaluate(() => window.__lateAudit?.trustedAtlasTransfers?.length ?? 0),
    map = page.locator('.orbital-map');
  const risk = map.locator('.prototype-section input[type="checkbox"]');
  if (await risk.isVisible()) await risk.check();
  await map.getByRole('button', { name: 'Fly shuttle to destination', exact: true }).click();
  await Promise.race([
    map.waitFor({ state: 'hidden', timeout: 90000 }),
    map
      .locator('.prototype-section [role="alert"]')
      .waitFor({ state: 'visible', timeout: 90000 })
      .then(async () => {
        throw Error(await map.locator('.prototype-section [role="alert"]').innerText());
      }),
  ]);
  // Map dismissal precedes the asynchronous shuttle launch and terrain transfer.
  await page.locator('.arrival').waitFor({ state: 'hidden', timeout: 90000 });
  const snapshot = await waitState((s) => !s.app.isWorldLoading, 90000);
  await waitPolarNativeTerrain(page);
  const proof = await page.evaluate(() => ({
    transfers: window.__lateAudit?.trustedAtlasTransfers ?? [],
    forbidden: window.__lateAudit?.forbiddenCalls ?? ['missing travel guard'],
  }));
  const receipt = proof.transfers.at(-1);
  if (
    proof.transfers.length !== before + 1 ||
    !receipt?.trusted ||
    receipt.outcome !== 'succeeded' ||
    proof.forbidden.length
  )
    throw Error('Missing trusted ordinary atlas transfer receipt: ' + JSON.stringify(proof));
  if (snapshot.spatial?.chart !== selection.frame)
    throw Error('Actual destination chart differs from clicked atlas destination');
  return { selection, receipt, forbiddenCalls: proof.forbidden.length, spatial: snapshot.spatial };
}
