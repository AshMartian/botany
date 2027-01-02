// Bounded macros over the ordinary player UI; no store writes or simulation hooks.
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  cachedTarget,
  cachedFlight,
  cachedAutopilot,
  flightOutcome,
  mapDistance,
  playerName,
  lookInput,
  gatherInput,
  gatherAction,
  packCount,
} from './contract.mjs';
import { readQuestSnapshot } from './quests.mjs';
export function createControls({ page, state, config, data, manifest }) {
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const sleep = (ms) => page.waitForTimeout(ms);
  async function closeAtlas() {
    const close = button('Close atlas');
    if (await close.isVisible()) await close.click();
  }
  async function leaveDrone() {
    if ((await state()).placing) throw Error('Finish or cancel the placement preview first.');
    const world = page.getByTestId('world-build-view');
    if (await world.isVisible()) {
      await world.getByRole('button', { name: 'Done', exact: true }).click();
      await world.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => window.scene.activeCamera?.name !== 'construction-view');
    }
  }
  async function atlas() {
    if (await button('Close atlas').isVisible()) return;
    await leaveDrone();
    const open = button('Open orbital atlas');
    if (!(await open.isVisible()) && (await button('Open navigation').isVisible()))
      await button('Open navigation').click();
    if (await open.isVisible()) await open.click();
    else if (await button('Atlas').isVisible()) await button('Atlas').click();
    else throw Error('Close the current dialog before opening the atlas.');
    await button('Close atlas').waitFor();
  }
  async function waypoint(body, keepOpen = false) {
    const initial = await state();
    const target = cachedTarget(manifest, body.x, body.z, initial.terrainRadius);
    if (
      !initial.navigation?.pending &&
      !initial.navigation?.error &&
      initial.navigation?.waypoint &&
      mapDistance(initial.navigation.waypoint, target) < 1e-7
    ) {
      if (keepOpen) await atlas();
      else await closeAtlas();
      return { waypoint: initial.navigation.waypoint, saved: true, unchanged: true };
    }
    await atlas();
    const summary = page.getByLabel('Edit destination coordinates');
    if (!(await summary.evaluate((e) => e.parentElement.open))) await summary.click();
    for (const axis of ['x', 'z']) {
      const input = page.getByLabel('Destination map ' + axis.toUpperCase(), { exact: true });
      await input.fill(String(target[axis]));
      await input.press('Tab');
    }
    const save = button(/^Set (?:waypoint|& redirect)$/);
    if (await save.isVisible()) await save.click();
    await page.waitForFunction(
      () => !window.__colonyStores().get('navigation').pending.waypoint,
      null,
      { timeout: 15000 }
    );
    const actual = (await state()).navigation;
    if (
      actual?.error ||
      !actual?.waypoint ||
      Math.hypot(actual.waypoint.x - target.x, actual.waypoint.z - target.z) > 1e-7
    )
      throw Error(actual?.error || 'The waypoint was not confirmed.');
    if (!keepOpen) await closeAtlas();
    return { waypoint: actual.waypoint, saved: true };
  }
  // Only remember the requested target. Live position, mode and touchdown
  // determine the outcome, including on repeated bounded observation calls.
  let lastFlight;
  async function fly(body) {
    const seconds = body.seconds ?? 15;
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 20)
      throw Error('Flight observation budget is 0–20 seconds.');
    const initial = await state();
    const target = cachedFlight(manifest, initial, body);
    const report = (snapshot, feedback) => flightOutcome(snapshot, target, feedback);
    const before = initial.ship;
    const repeat =
      lastFlight && Math.hypot(lastFlight.x - target.x, lastFlight.z - target.z) < 1e-7;
    const observed = report(initial);
    if (observed.arrived) return observed;
    if (before?.busy || (before?.piloting && before.mode === 'autopilot')) {
      if (!repeat)
        return report(
          initial,
          'A ship operation is already running. Observe it before issuing another flight.'
        );
    } else {
      await waypoint(body, true);
      const risk = page.getByRole('checkbox', {
        name: /Accept future flood exposure|Proceed with unverified elevation/,
      });
      if (await risk.isVisible()) {
        if (body.acknowledgeRisk !== true)
          return report(
            await state(),
            'Review the atlas warning and explicitly acknowledge the landing risk to proceed.'
          );
        if (!(await risk.isChecked())) await risk.check();
      }
      const fly = button('Fly shuttle to destination');
      if (!(await fly.isEnabled())) {
        const reason = await page.locator('.prototype-section').innerText();
        return report(await state(), reason);
      }
      await fly.click();
      lastFlight = target;
    }
    const end = Date.now() + seconds * 1000;
    // The game owns the entire trajectory, including streaming, fuel debits and touchdown.
    // Poll just its progress flags until the real-time observation budget runs out.
    while (Date.now() < end) {
      const active = await page.evaluate(() => {
        const ship = window.__colonyStores().get('personal-starship');
        return ship.busy || (ship.piloting && ship.mode === 'autopilot');
      });
      if (!active) break;
      await sleep(Math.min(400, Math.max(0, end - Date.now())));
    }
    return report(await state());
  }
  async function ship(body) {
    const actions = {
      summon: 'Summon ship to me',
      watch: 'Watch ship',
      board: 'Board shuttle',
      exit: 'Exit ship',
      land: 'Land · 1.2%',
      refuel: /^Refuel/,
      'autopilot-on': 'Autopilot off',
      'autopilot-off': 'Autopilot on',
    };
    if (!Object.hasOwn(actions, body.action))
      throw Error('Use summon, watch, board, exit, land, refuel, autopilot-on or autopilot-off.');
    if (body.action === 'summon') await atlas();
    else await closeAtlas();
    const before = await state();
    if (body.action.startsWith('autopilot-') && !before.ship?.piloting)
      throw Error('Board Pioneer before toggling autopilot.');
    if (body.action === 'autopilot-on' && before.ship?.mode !== 'autopilot')
      cachedAutopilot(manifest, before);
    if (
      (body.action === 'autopilot-on' && before.ship?.mode === 'autopilot') ||
      (body.action === 'autopilot-off' && before.ship?.mode === 'manual')
    )
      return { unchanged: true, ship: before.ship };
    const action = button(actions[body.action]);
    if (body.action === 'board' || body.action === 'refuel') {
      const key = body.action === 'board' ? 'F' : 'E';
      const available =
        !before.placing &&
        !before.ship?.piloting &&
        (await page.evaluate((key) => {
          const prompt = window
            .__colonyStores()
            .get('player')
            .interactions.find((a) => a.key === key);
          return prompt?.targetId === 'personal-starship' && !prompt.disabled;
        }, key));
      if (!available)
        throw Error('Aim at Pioneer near its front stairs until the requested action is enabled.');
      if (await action.isVisible()) await action.click();
      else {
        const prompt = page
          .getByTestId('machine-glance')
          .locator('.glance-action:not([aria-disabled=true])')
          .filter({ hasText: body.action === 'board' ? 'Board shuttle' : 'Refuel +' });
        if (!(await prompt.isVisible()))
          throw Error('Keep the Pioneer target prompt visible before interacting.');
        await page.locator('#canvas').focus();
        await page.keyboard.press('Key' + key);
      }
    } else {
      if (!(await action.isVisible()) || !(await action.isEnabled()))
        throw Error(
          'The normal ' +
            body.action +
            ' control is unavailable. Approach the ship or finish the current flight.'
        );
      await action.click();
    }
    if (body.action === 'autopilot-on') lastFlight = before.navigation.waypoint;
    if (body.action === 'summon' || body.action === 'land') lastFlight = undefined;
    if (body.action === 'summon') await closeAtlas();
    // Refuel and board share the normal crosshair input cooldown (up to 675 ms).
    await sleep(body.action === 'refuel' ? 700 : 300);
    const actual = await state();
    return { action: body.action, ship: actual.ship, feedback: actual.ship?.error || '' };
  }
  let framed;
  async function view(body) {
    const mode = body.mode;
    if (
      ![
        'player',
        'atlas',
        'overview',
        'oblique',
        'ship-chase',
        'ship-orbit',
        'ship-overhead',
      ].includes(mode)
    )
      throw Error('Unknown view mode.');
    if (mode === 'atlas') {
      await atlas();
      return { view: 'atlas' };
    }
    await closeAtlas();
    const s = await state();
    if (mode.startsWith('ship-')) {
      const wanted = mode.slice(5).replace(/^./, (v) => v.toUpperCase());
      for (let i = 0; i <= 3; i++) {
        const current = await state();
        if (
          current.ship?.cameraMode === wanted &&
          (current.ship.piloting || current.ship.watching || (await button(/^Camera:/).isVisible()))
        )
          return { view: mode, camera: current.camera, ship: current.ship };
        if (i === 3) break;
        const cycle = button(/^(Camera, View:|Camera:)/);
        if (!(await cycle.isVisible()))
          throw Error('Board the ship or choose Watch ship before selecting a flight camera.');
        await cycle.click();
      }
      throw Error('Flight camera did not reach the requested mode.');
    }
    if (await page.getByRole('dialog', { name: 'Pioneer flight' }).isVisible())
      throw Error('Wait for flight to finish before changing to a ground camera.');
    if (s.ship?.piloting)
      throw Error(
        'Use a ship camera while piloting; land and exit before returning to the player view.'
      );
    if (s.ship?.watching) await button('Return to robot').click();
    if (mode === 'player') {
      await leaveDrone();
      return { view: 'player', camera: (await state()).camera };
    }
    if (s.placing) throw Error('Finish or cancel the placement preview first.');
    const ui = page.getByTestId('world-build-view');
    if (
      framed?.mode === mode &&
      (await ui.isVisible()) &&
      JSON.stringify(s.camera) === framed.camera
    )
      return { view: mode, camera: s.camera, unchanged: true };
    if (!(await ui.isVisible())) {
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyN');
    }
    await ui.waitFor();
    await page.getByTestId('world-build-view').and(page.locator('[data-camera="drone"]')).waitFor();
    const inspector = page.getByTestId('building-inspector');
    if (await inspector.isVisible())
      await inspector
        .getByRole('button', { name: 'Close building inspector', exact: true })
        .click();
    const manage = ui.getByRole('button', { name: 'Manage', exact: true });
    if ((await manage.getAttribute('aria-pressed')) !== 'true') await manage.click();
    // Center resets pitch and zoom. A vertical middle drag orbits without accumulating yaw.
    await ui.getByRole('button', { name: 'Center on player', exact: true }).click();
    if (mode === 'overview') {
      for (let i = 0; i < 3; i++)
        await ui.getByRole('button', { name: 'Zoom out', exact: true }).click();
    }
    const point = await page.evaluate(
      (dy) => {
        for (const fx of [0.2, 0.35, 0.5, 0.65])
          for (const fy of [0.55, 0.45, 0.65]) {
            const x = innerWidth * fx,
              y = innerHeight * fy;
            if (
              [y, y + dy].every((py) =>
                document.elementFromPoint(x, py)?.closest('[data-testid=world-ground]')
              )
            )
              return { x, y, dy };
          }
        return null;
      },
      mode === 'overview' ? 80 : -60
    );
    if (!point) throw Error('The camera gesture is covered by a panel.');
    await page.mouse.move(point.x, point.y);
    await page.mouse.down({ button: 'middle' });
    try {
      await page.mouse.move(point.x, point.y + point.dy, { steps: 6 });
    } finally {
      await page.mouse.up({ button: 'middle' });
    }
    const camera = (await state()).camera;
    framed = { mode, camera: JSON.stringify(camera) };
    return { view: mode, camera };
  }
  async function name(body) {
    const name = playerName(body.name);
    await closeAtlas();
    await leaveDrone();
    const open = button('Open mission menu');
    const input = page
      .getByTestId('shared-colony-info')
      .getByLabel('Your callsign', { exact: true });
    if (!(await input.isVisible())) await open.click();
    await input.waitFor();
    if ((await input.getAttribute('aria-busy')) === 'true')
      throw Error('Callsign update in progress; wait before renaming.');
    if ((await state()).identity?.name !== name) {
      await input.fill(name);
      const response = page.waitForResponse(
        (r) => r.url().endsWith('/profile') && r.request().method() === 'POST'
      );
      await input.press('Enter');
      const reply = await response,
        confirmed = await reply.json();
      if (!reply.ok() || confirmed.name !== name)
        throw Error(confirmed.error || 'The callsign was not confirmed.');
      await page.waitForFunction(
        (name) => window.__GAME_DEBUG__.getState().multiplayer?.name === name,
        name,
        { timeout: 15000 }
      );
    }
    if ((await input.inputValue()) !== name) await input.press('Escape');
    config.callsign = name;
    if (body.chosenBy === 'agent') {
      if (config.agentChosenName !== name || !config.agentNamedAt)
        config.agentNamedAt = new Date().toISOString();
      config.agentChosenName = name;
    } else if (config.agentChosenName !== name) {
      delete config.agentNamedAt;
      delete config.agentChosenName;
    }
    await fs.writeFile(path.join(data, 'config.json.next'), JSON.stringify(config, null, 2));
    await fs.rename(path.join(data, 'config.json.next'), path.join(data, 'config.json'));
    await button(/^Resume mission/).click();
    await page.getByTestId('shared-colony-info').waitFor({ state: 'hidden' });
    return {
      name,
      identity: (await state()).identity,
      chosenBy: body.chosenBy === 'agent' ? 'agent' : 'operator',
    };
  }
  async function quest(body) {
    if (!['open', 'close', 'track', 'turn-in'].includes(body.action))
      throw Error('Use quest open, close, track or turn-in.');
    const journal = page.getByTestId('quest-journal');
    const initialQuests = await page.evaluate(readQuestSnapshot);
    if (
      body.action === 'track' &&
      initialQuests.trackedId === body.id &&
      initialQuests.current?.id === body.id &&
      initialQuests.current?.trackable
    )
      return { action: body.action, id: body.id, unchanged: true, quests: initialQuests };
    if (body.action === 'close') {
      if (await journal.isVisible()) await button('Close quest journal').click();
      return { action: body.action, quests: await page.evaluate(readQuestSnapshot) };
    }
    if (['track', 'turn-in'].includes(body.action) && (typeof body.id !== 'string' || !body.id))
      throw Error('A quest ID from the current quest observation is required.');
    if (!(await journal.isVisible())) {
      if ((await state()).placing) throw Error('Finish or cancel the placement preview first.');
      await closeAtlas();
      const open = button(/^Open quest (journal|list)$/);
      if (!(await open.isVisible())) throw Error('Close the current dialog before opening quests.');
      await open.click();
    }
    await journal.waitFor();
    if ((await page.evaluate(readQuestSnapshot)).journal?.page !== 'quests')
      await journal.getByRole('button', { name: 'Quests', exact: true }).click();
    if (body.id) {
      const browse = journal.getByRole('button', { name: '← Browse all quests', exact: true });
      if (await browse.isVisible()) await browse.click();
      const search = journal.getByRole('searchbox', { name: 'Search quests' });
      if ((await search.isVisible()) && (await search.inputValue())) await search.fill('');
      const all = journal.getByRole('button', { name: 'All quests', exact: true });
      if ((await all.getAttribute('aria-pressed')) !== 'true') await all.click();
      const row = journal.getByTestId('quest-row-' + body.id);
      if (!(await row.isVisible()))
        throw Error('Unknown or unavailable quest ID. Observe quests again.');
      await row.click();
    }
    let unchanged = false;
    if (body.action === 'track') {
      const track = journal.getByTestId('quest-track');
      if (!(await track.isVisible())) throw Error('Only an incomplete quest can be tracked.');
      unchanged = (await track.getAttribute('aria-pressed')) === 'true';
      if (!unchanged) await track.click();
      await page.waitForFunction(
        (id) => window.__colonyStores().get('guidance').trackedQuestId === id,
        body.id,
        { timeout: 15000 }
      );
    } else if (body.action === 'turn-in') {
      const submit = journal.getByTestId('quest-submit');
      if (!(await submit.isVisible()) || !(await submit.isEnabled()))
        throw Error('Quest turn-in is unavailable: it must be complete and not already claimed.');
      await submit.click();
      await page.waitForFunction(() => !window.__colonyStores().get('guidance').submitting, null, {
        timeout: 15000,
      });
      const claimed = await page.evaluate((id) => {
        const stores = window.__colonyStores();
        return (
          stores.get('guidance').submittedIds.includes(id) ||
          !!stores.get('colony').data.questAwards[id]
        );
      }, body.id);
      if (!claimed) throw Error('The normal quest turn-in was not confirmed.');
    }
    return {
      action: body.action,
      id: body.id,
      unchanged,
      quests: await page.evaluate(readQuestSnapshot),
    };
  }
  async function paused() {
    return data ? JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8')).paused === true : false;
  }
  async function look(body) {
    const delta = lookInput(body), before = await state();
    if (await paused()) throw Error('Campaign paused by its operator.');
    if (before.placing || before.ship?.piloting || before.ship?.busy || before.view !== 'ground' || before.camera?.name !== 'player')
      throw Error('Return to the walking player and finish placement before looking.');
    const point = await page.evaluate(({ dx, dy }) => {
      const canvas = document.getElementById('canvas'), r = canvas?.getBoundingClientRect();
      if (!r) return null;
      for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7]) for (const fy of [0.5, 0.6, 0.4, 0.7, 0.3]) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        if (x + dx < r.left + 8 || x + dx > r.right - 8 || y + dy < r.top + 8 || y + dy > r.bottom - 8) continue;
        if ([{ x, y }, { x: x + dx, y: y + dy }].every((p) => document.elementFromPoint(p.x, p.y) === canvas)) return { x, y };
      }
      return null;
    }, delta);
    if (!point) throw Error('The native look gesture is covered by a panel. Close it first.');
    await page.mouse.move(point.x, point.y);
    await page.mouse.down({ button: 'right' });
    try { await page.mouse.move(point.x + delta.dx, point.y + delta.dy, { steps: 6 }); }
    finally { await page.mouse.up({ button: 'right' }); }
    await sleep(400);
    const after = await state(), a = before.camera?.rotation, b = after.camera?.rotation;
    const changed = !!a && !!b && ['x', 'y', 'z'].some((key) => Math.abs(b[key] - a[key]) > 0.0001);
    return { status: changed ? 'progress' : 'blocked', changed, before: before.camera, camera: after.camera,
      interactions: after.interactions, feedback: changed ? '' : 'Native drag produced no observed camera rotation.' };
  }
  async function gather(body) {
    const input = gatherInput(body), initial = await state();
    if (await paused()) throw Error('Campaign paused by its operator.');
    gatherAction(initial, input.item, config.zone);
    const before = packCount(initial.pack, input.item), deadline = Date.now() + input.seconds * 1000;
    let current = initial, attempts = 0, stopReason = 'time-budget';
    while (attempts < input.strikes && Date.now() < deadline) {
      if (await paused()) { stopReason = 'paused'; break; }
      current = await state();
      const action = gatherAction(current, input.item, config.zone);
      if (!action) { stopReason = 'matching-action-unavailable'; break; }
      if (action.disabled || action.pending || action.cooldownReadyAt > Date.now()) {
        if (action.pending || action.cooldownReadyAt > Date.now()) { await sleep(Math.min(150, Math.max(0, deadline - Date.now()))); continue; }
        stopReason = action.detail || action.text; break;
      }
      const prior = packCount(current.pack, input.item);
      if (await paused()) { stopReason = 'paused'; break; }
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyF'); attempts++;
      const confirmBy = Math.min(deadline, Date.now() + 2500);
      do {
        await sleep(Math.min(100, Math.max(0, confirmBy - Date.now()))); current = await state();
      } while (Date.now() < confirmBy && packCount(current.pack, input.item) <= prior);
      if (packCount(current.pack, input.item) <= prior) { stopReason = 'no-confirmed-pack-gain'; break; }
      stopReason = attempts === input.strikes ? 'strike-limit' : 'time-budget';
    }
    const after = packCount(current.pack, input.item), gained = after - before;
    return { status: gained > 0 ? 'progress' : 'blocked', item: input.item, attempts, before, after, gained,
      stopReason, position: current.position, interactions: current.interactions };
  }
  return (body) => ({ waypoint, fly_to: fly, ship, view, name, quest, look, gather })[body.command](body);
}
