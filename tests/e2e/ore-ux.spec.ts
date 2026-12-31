import { chooseOption } from './helpers/selection';
import { test, expect, type Locator } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
// Real survey/assignment/shortcuts; full/depleted/other-chart stock is explicitly
// seeded to stress presentation, not measure paid progression or economy.
test('ore survey, saved assignments and optional pipeline remain reachable at every viewport', async ({
  page,
}, info) => {
  const evidence = path.resolve(process.env.ORE_UX_EVIDENCE_DIR || 'playtest-results/ore-ux');
  mkdirSync(evidence, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  // Discoveries is now a journal. Equip a fixture scanner and scan in the field.
  const before = await page.evaluate(async () => {
    const ip = '/src/stores/inventoryStore.ts';
    const inv = (await import(ip)).useInventoryStore();
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('scanner'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('scanner').stackId);
    return inv.items.map((i: any) => [i.id, i.quantity]);
  });
  if (info.project.use.hasTouch)
    await page.getByRole('button', { name: 'Nearby scan', exact: true }).tap();
  else await page.getByRole('button', { name: 'Scan', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const pp = '/src/stores/productionStore.ts';
        return (await import(pp)).useProductionStore().data.surveyEquipment?.history.length;
      })
    )
    .toBe(1);
  const surveyPanel = page.getByTestId('ore-survey-panel');
  const discoveries = async () => {
    await page.evaluate(() => (window as any).__GAME_DEBUG__.openMachineMenu('terr_a', 'terr_a'));
    await page.getByRole('button', { name: 'Discoveries', exact: true }).click();
  };
  await discoveries();
  await expect.poll(() => surveyPanel.locator('.veins > li').count()).toBeGreaterThan(0);
  const discovery = await page.evaluate(async () => {
    const pp = '/src/stores/productionStore.ts',
      ip = '/src/stores/inventoryStore.ts';
    const p = (await import(pp)).useProductionStore();
    return {
      items: (await import(ip)).useInventoryStore().items.map((i: any) => [i.id, i.quantity]),
      known: Object.values(p.data.ore.deposits),
      delivered: p.data.ore.delivered,
    };
  });
  expect(discovery.items).toEqual(before);
  expect(discovery.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
  await expect
    .poll(() =>
      surveyPanel
        .locator('.vein-heading img')
        .evaluateAll((images) =>
          images.every(
            (i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0
          )
        )
    )
    .toBe(true);
  await surveyPanel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-survey.png`) });
  await page.getByTestId('machine-close-button').click();
  const fixture = await page.evaluate(async () => {
    const pp = '/src/stores/productionStore.ts',
      bp = '/src/stores/buildingStore.ts',
      mp = '/src/stores/machineStore.ts',
      cp = '/src/models/terrain/OreCoordinates.ts',
      wp = '/src/models/terrain/WorldManager.ts',
      playerp = '/src/stores/playerStore.ts';
    const p = (await import(pp)).useProductionStore(),
      b = (await import(bp)).useBuildingStore(),
      m = (await import(mp)).useMachineStore(),
      coord = await import(cp),
      world = (await import(wp)).default,
      player = (await import(playerp)).usePlayerStore();
    const foot = (window as any).scene.getMeshByName('playerFoot_' + player.selfPlayerId);
    const chosen = (Object.values(p.data.ore.deposits) as any[])
      .map((deposit) => ({ deposit, point: coord.oreToEngine(deposit) }))
      .filter((row) => row.point)
      .sort(
        (a, b) =>
          Math.hypot(a.point.x - foot.position.x, a.point.z - foot.position.z) -
          Math.hypot(b.point.x - foot.position.x, b.point.z - foot.position.z)
      )[0];
    const id = (window as any).__GAME_DEBUG__.placeBuildingNearPlayer(
        'excavator_01',
        chosen.point.x + 12 - foot.position.x,
        chosen.point.z - foot.position.z
      ),
      site = b.placedBuildings.find((s: any) => s.id === id),
      global = world.toGlobal(site.position);
    site.anchorVersion = 2;
    site.surfaceFrameVersion = 2;
    site.globalPosition = { x: global.x, y: site.position.y, z: global.z };
    const seedModule = '/scripts/qa/seed-sites.ts';
    await (await import(seedModule)).seedSites(b, [id]);
    await m.toggleMachineEnabled(id);
    await p.transact(({ production }: any) => {
      production.units[id] = { stock: { [chosen.deposit.itemId]: 32 }, batches: 0, progress: 0 };
      return '';
    });
    return {
      id,
      depositId: chosen.deposit.id,
      itemId: chosen.deposit.itemId,
      known: Object.keys(p.data.ore.deposits).length,
      activeFrame: coord.activeOreFrame(),
      depositFrame: chosen.deposit.frame ?? 'raster',
    };
  });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    fixture.id
  );
  const work = page.getByTestId('excavator-work-panel');
  const checkFull = async () => {
    const notice = work.getByTestId('excavator-ore-full');
    await expect(notice).toContainText('32 / 32 · Collect in Inventory');
    await expect(notice).toBeInViewport({ ratio: 1 });
    const legible = await notice.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 1, r.bottom - 1].every((y) =>
        el.contains(document.elementFromPoint(r.x + r.width / 2, y))
      );
    });
    expect(legible).toBe(true);
  };
  await chooseOption(work.getByLabel('Collection target'), fixture.itemId);
  await expect(page.getByTestId('ore-production-reserve')).toContainText('48 / 48 raw units');
  await checkFull();
  fixture.depositId = await page.evaluate(async (id) => {
    const pp = '/src/stores/productionStore.ts';
    return (await import(pp)).useProductionStore().data.units[id].oreDepositId;
  }, fixture.id);
  await expect(work.getByLabel('Excavation pattern')).toHaveCount(0);
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-assigned-full.png`) });
  const closeInspector = page.getByRole('button', { name: 'Close building inspector' });
  await closeInspector.click();
  await page.reload();
  await page.locator('.play .button').first().click();
  await page.waitForFunction(
    () => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned,
    null,
    { timeout: 90000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    fixture.id
  );
  await expect(work.getByLabel('Collection target')).toHaveAttribute('data-value', fixture.itemId);
  await expect(page.getByTestId('ore-production-reserve')).toContainText('48 / 48 raw units');
  await expect(work.getByTestId('excavator-ore-full')).toContainText('32 / 32');
  const targets: any[] = [];
  const fit = async (control: Locator) => {
    // Quest notifications can overlap this panel for up to 10 seconds.
    // Check eventual reachability and record the wait separately from input.
    const started = Date.now();
    await expect(async () => {
      // Bring the target clear of the fixed header and footer before hit testing.
      await control.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const r = await control.evaluate((e) => {
        const b = e.getBoundingClientRect(),
          hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return {
          label: e.getAttribute('aria-label') || e.textContent?.trim(),
          left: b.left,
          right: b.right,
          top: b.top,
          bottom: b.bottom,
          height: b.height,
          vw: innerWidth,
          vh: innerHeight,
          hit: !!hit && (e === hit || e.contains(hit)),
        };
      });
      expect(r.left, JSON.stringify(r)).toBeGreaterThanOrEqual(-1);
      expect(r.right, JSON.stringify(r)).toBeLessThanOrEqual(r.vw + 1);
      expect(r.top, JSON.stringify(r)).toBeGreaterThanOrEqual(-1);
      expect(r.bottom, JSON.stringify(r)).toBeLessThanOrEqual(r.vh + 1);
      expect(r.height, JSON.stringify(r)).toBeGreaterThanOrEqual(43.9);
      expect(r.hit, JSON.stringify(r)).toBe(true);
      targets.push({ ...r, waitMs: Date.now() - started });
    }).toPass({ timeout: 12000 });
  };
  for (const control of await work.locator('input:visible,select:visible,button:visible').all())
    await fit(control);
  await work.getByRole('button', { name: 'Mark vein surface' }).click();
  const waypointCorrect = await page.evaluate(async (f) => {
    const np = '/src/stores/navigationStore.ts',
      pp = '/src/stores/productionStore.ts',
      cp = '/src/models/terrain/OreCoordinates.ts',
      ap = '/src/models/navigation/AtlasCoordinates.ts';
    const n = (await import(np)).useNavigationStore(),
      p = (await import(pp)).useProductionStore(),
      point = (await import(cp)).oreGeographicPoint(p.data.ore.deposits[f.depositId]);
    return JSON.stringify(n.waypoint) === JSON.stringify((await import(ap)).clampPoint(point));
  }, fixture);
  expect(waypointCorrect).toBe(true);
  const seededOre = await page.evaluate(async (f) => {
    const pp = '/src/stores/productionStore.ts',
      op = '/src/models/terrain/UndergroundOre.ts',
      cp = '/src/models/terrain/OreCoordinates.ts';
    const p = (await import(pp)).useProductionStore(),
      core = await import(op),
      coord = await import(cp);
    await p.transact(({ production }: any) => {
      for (const d of Object.values(production.ore.deposits) as any[])
        if (d.itemId === f.itemId) d.spent = d.capacity;
      const remote = core.candidatesNear(
        { x: 0, y: 0, z: 0 },
        48,
        () => 0,
        coord.activeOreFrame() === 'north' ? 'south' : 'north'
      )[0];
      remote.geographicCenter = coord.oreGeographicPoint(remote);
      if (remote.itemId === f.itemId) remote.spent = remote.capacity;
      production.ore.deposits[remote.id] = remote;
      return '';
    });
    return JSON.stringify(p.data.ore);
  }, fixture);
  await expect(work.getByTestId('excavator-target-hint')).toContainText('Switch resources');
  await expect(page.getByTestId('ore-production-reserve')).toContainText('0 / 48 raw units');
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-exhausted.png`) });
  await chooseOption(work.getByLabel('Collection target'), '');
  await expect(work.getByLabel('Excavation pattern')).toBeVisible();
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-return-full.png`) });
  await checkFull();
  await chooseOption(work.getByLabel('Excavation pattern'), 'tunnel');
  await work.getByRole('spinbutton', { name: 'Heading (degrees)', exact: true }).fill('91');
  await work.getByRole('slider').focus();
  await work.getByRole('slider').press('Home');
  await work.getByRole('slider').press('ArrowRight');
  await work.getByTestId('save-excavator-work-order').click();
  await expect(work.getByRole('status')).toContainText('work order saved');
  const afterReturn = await page.evaluate(async () => {
    const pp = '/src/stores/productionStore.ts';
    return JSON.stringify((await import(pp)).useProductionStore().data.ore);
  });
  expect(afterReturn).toBe(seededOre);
  await closeInspector.click();
  await discoveries();
  await expect(surveyPanel).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(surveyPanel).toContainText('Vein exhausted');
  const showAll = surveyPanel.getByRole('button', { name: /^Show all/ });
  if (await showAll.count()) await showAll.click();
  await expect(surveyPanel).toContainText('Another region');
  const guide = surveyPanel.getByTestId('ore-pipeline-guide');
  await expect(guide.getByTestId('ore-pipeline-progress')).toContainText('/ 4');
  for (const control of await surveyPanel.locator('button:visible,summary:visible').all())
    await fit(control);
  const overflow = await page
    .locator('.machine-content')
    .evaluate((e) => e.scrollWidth - e.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await guide.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-ore-chapter.png`) });
  await guide.getByRole('button', { name: 'Ore refining recipes' }).click();
  const details = page.getByTestId('quest-detail');
  await expect(details.getByRole('heading', { name: /Refine both ore types/ })).toBeVisible();
  await expect(details).toContainText('2 Iron Ore into Iron');
  await expect(details).toContainText('2 Silica Ore into Silicon');
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.screenshot({ path: path.join(evidence, `${info.project.name}-ore-recipe.png`) });
  const mainGoals = await page.evaluate(async () => {
    const qp = '/src/stores/questStore.ts';
    return (await import(qp)).useQuestStore().objectives.filter((q: any) => !q.optional).length;
  });
  expect(mainGoals).toBe(37);
  const sourceFiles = [
    'src/views/gui/OreSurveyPanel.vue',
    'src/views/gui/OrePipelineGuide.vue',
    'src/views/gui/ExcavatorWorkPanel.vue',
    'src/views/gui/ProductionPanel.vue',
    'src/views/gui/MachineMenu.vue',
    'src/views/gui/QuestGuide.vue',
    'src/views/gui/hubNavigation.ts',
    'src/views/gui/useOreSurvey.ts',
    'src/models/machines/OreSurveyPresentation.ts',
    'src/stores/questStore.ts',
    'src/models/terrain/OreCoordinates.ts',
    'src/models/machines/StoragePresentation.ts',
    'src/models/machines/MachineSDK.ts',
    'src/models/machines/CargoPresentation.ts',
    'src/views/gui/BuildMenu.vue',
    'src/views/gui/CrosshairTooltip.vue',
    'src/views/gui/Crosshair.vue',
    'src/views/gui/FieldSurvey.vue',
  ];
  writeFileSync(
    path.join(evidence, `${info.project.name}-measurements.json`),
    JSON.stringify(
      {
        frozenSourceRoot: process.env.STORAGE_QA_ROOT || null,
        runtimeDependencyHashes: Object.fromEntries(
          [
            'src/stores/productionStore.ts',
            'src/models/machines/Production.ts',
            'src/models/machines/GroundNavigation.ts',
            'src/models/terrain/OreWorkPlan.ts',
            'src/models/terrain/WorldManager.ts',
            'src/models/terrain/PlanetTopology.ts',
            'src/models/machines/HaulJob.ts',
            'src/services/RoverService.ts',
            'src/services/RoverVisualMotion.ts',
          ].map((file) => [
            file,
            createHash('sha256')
              .update(readFileSync(path.join(process.env.STORAGE_QA_ROOT || process.cwd(), file)))
              .digest('hex'),
          ])
        ),
        scope:
          'Real survey/assignment/actions; seeded full/depleted/remote presentation. Not paid progression or economy.',
        viewport: info.project.use.viewport,
        knownAfterSurvey: fixture.known,
        activeFrame: fixture.activeFrame,
        depositFrame: fixture.depositFrame,
        inventoryUnchanged: true,
        deliveryReceiptsAfterSurvey: discovery.delivered,
        assignmentSurvivedReload: true,
        outputRetained: 32,
        fullAndExhaustedVisible: true,
        returnedLocalMode: true,
        oreLedgerPreservedOnReturn: true,
        waypointCorrect,
        discoveriesVisible: true,
        oneDialog: true,
        refiningQuestVisible: true,
        mainGoals,
        overflow,
        pageErrors: errors,
        targets,
        sourceHashes: Object.fromEntries(
          sourceFiles.map((file) => [
            file,
            createHash('sha256')
              .update(readFileSync(path.join(process.env.STORAGE_QA_ROOT || process.cwd(), file)))
              .digest('hex'),
          ])
        ),
      },
      null,
      2
    )
  );
  expect(errors).toEqual([]);
});
