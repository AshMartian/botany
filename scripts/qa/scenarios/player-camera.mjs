import fs from 'node:fs/promises';
import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
const { countUiClicks } = await uiAuditHelper();
const VERTICAL = Math.PI / 2;
// Imports only observe. All game changes use trusted player input.
async function pose(page) {
  return page.evaluate(async () => {
    const p = (await import('/src/stores/playerStore.ts')).usePlayerStore(),
      v = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore(),
      i = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
    const s = window.scene,
      id = p.selfPlayerId,
      m = (n) => s.getMeshById(n + '_' + id),
      xyz = (v) => v && { x: v.x, y: v.y, z: v.z };
    const foot = m('playerFoot'),
      head = m('playerHead'),
      root = m('characterRoot'),
      sk = root?.getChildMeshes().find((m) => m.skeleton)?.skeleton;
    return {
      time: performance.now(),
      mode: v.mode,
      saving: v.saving,
      storageMessage: v.storageMessage,
      foot: xyz(foot.position),
      yaw: foot.rotation.y,
      pitch: head.rotation.x,
      eye: xyz(head.position),
      camera: xyz(s.activeCamera.globalPosition),
      cameraRotation: xyz(s.activeCamera.rotation),
      cameraForward: xyz(s.activeCamera.getForwardRay().direction),
      cameraName: s.activeCamera.name,
      rootEnabled: root?.isEnabled(),
      bodyYaw: m('characterBody')?.rotation.y,
      bones: sk?.bones
        .filter((b) => /(?:Head|Neck)$/.test(b.name))
        .map((b) => ({
          name: b.name,
          quaternion: b.getTransformNode()?.rotationQuaternion?.asArray(),
        })),
      grounded: !p.selfPlayer.move.isFlying,
      speed: p.selfPlayer.move.speed,
      speedType: p.selfPlayer.move.speedType,
      moving: p.selfPlayer.move.forward.isMoving,
      forward: { ...p.selfPlayer.move.forward },
      jumpRunning: p.selfPlayer.move.jumpRunning,
      terrain: window.terrainManager?.sampleHeightAtEngine(foot.position.x, foot.position.z)?.y,
      shell: s.meshes
        .filter((m) => m.name.startsWith('Terr-A '))
        .map((m) => ({
          name: m.name,
          visible: m.isVisible,
          vertices: m.getTotalVertices(),
          head: !!m.metadata?.playerCameraHead,
        })),
      actions: p.interactions.map(({ key, text, disabled, detail }) => ({
        key,
        text,
        disabled,
        detail,
      })),
      inventory: i.items.map(({ id, quantity }) => ({ id, quantity })),
      loadout: i.loadout.hand?.id,
    };
  });
}
async function record(qa, name) {
  await qa.page.waitForTimeout(300);
  const s = await pose(qa.page);
  qa.log('camera-pose', { name, observed: s });
  await fs.writeFile(path.join(qa.out, name + '-pose.json'), JSON.stringify(s, null, 2));
  await qa.checkpoint(name);
  return s;
}
// A full save export while input is held extends the gesture by its I/O time.
// Capture animation frames directly and retain durable saves at rest instead.
async function motionFrame(qa, name, delay = 0) {
  if (delay) await qa.page.waitForTimeout(delay);
  const observed = await pose(qa.page);
  observed.captureStartedAt = await qa.page.evaluate(() => performance.now());
  await qa.page.screenshot({ path: path.join(qa.out, name + '.png') });
  observed.captureFinishedAt = await qa.page.evaluate(() => performance.now());
  await fs.writeFile(path.join(qa.out, name + '-pose.json'), JSON.stringify(observed, null, 2));
  qa.log('camera-motion-frame', { name, observed });
  return observed;
}
async function brakingFrames(qa, name, samples) {
  const startedAt = await qa.page.evaluate(() => performance.now());
  const frames = [];
  for (const [index, delay] of [0, 80, 160].entries()) {
    const frame = await motionFrame(qa, name + '-' + index, delay);
    frames.push(frame);
    samples.push(frame);
  }
  qa.check(
    name + '-input-released',
    frames.every((frame) => !frame.moving),
    {
      startedAt,
      frames: frames.map(
        ({ time, captureStartedAt, captureFinishedAt, moving, speed, speedType }) => ({
          time,
          elapsedMs: time - startedAt,
          screenshotElapsed: [captureStartedAt - startedAt, captureFinishedAt - startedAt],
          moving,
          speed,
          speedType,
        })
      ),
    }
  );
}
async function look(qa, yaw, pitch) {
  if (!qa.touch && (await qa.page.evaluate(() => !!document.pointerLockElement))) {
    await qa.page.evaluate(() => document.exitPointerLock());
    await qa.page.waitForFunction(() => !document.pointerLockElement, null, { timeout: 1500 });
    const menuOpen = await qa.page.evaluate(
      async () => (await import('/src/stores/appStore.ts')).useAppStore().menuOpen
    );
    qa.log('qa-pointer-lock-release', {
      assistance: 'document.exitPointerLock browser state only; native Escape not verified',
      controls: 'trusted right drag after release',
      keys: 0,
      menuOpen,
    });
    qa.check('pointer-unlock-keeps-gameplay-open', !menuOpen, { menuOpen });
  }
  const initial = await pose(qa.page);
  const vertical = Math.abs(pitch) >= VERTICAL - 0.001;
  const effective = Math.max(-VERTICAL, Math.min(VERTICAL, pitch));
  const within = (s) =>
    Math.abs(Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw))) < 0.012 &&
    Math.abs(effective - s.pitch) < (vertical ? 0.0000001 : 0.025);
  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await pose(qa.page);
    if (within(before)) return before;
    const pt = await qa.page.evaluate((touch) => {
      for (const fx of [0.5, 0.35, 0.6, 0.25])
        for (const fy of [0.48, 0.4, 0.58]) {
          const x = Math.round(innerWidth * fx),
            y = Math.round(innerHeight * fy),
            element = document.elementFromPoint(x, y);
          if (touch ? element?.closest('#controller_look') : element?.id === 'canvas')
            return { x, y };
        }
      return null;
    }, qa.touch);
    if (!pt) throw Error('No unobstructed look surface');
    const session = qa.touch ? await qa.page.context().newCDPSession(qa.page) : null;
    let x = pt.x,
      y = pt.y,
      converged = false;
    const movePointer = async () => {
      if (session)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x, y, id: 1 }],
        });
      else await qa.page.mouse.move(x, y);
    };
    if (session)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y, id: 1 }],
      });
    else {
      await qa.page.mouse.move(x, y);
      await qa.page.mouse.down({ button: 'right' });
    }
    try {
      // Cross the touch drag threshold once; fine corrections stay held.
      x += 12;
      await movePointer();
      await qa.page.waitForTimeout(85);
      for (let step = 0; step < 24; step++) {
        const current = await pose(qa.page);
        if (within(current)) {
          converged = true;
          break;
        }
        const dx = Math.atan2(Math.sin(yaw - current.yaw), Math.cos(yaw - current.yaw));
        const dy = vertical
          ? Math.sign(pitch) * Math.max(0.2, Math.abs(effective - current.pitch))
          : effective - current.pitch;
        const scale = await qa.page.evaluate(() => window.average || 1);
        const clip = (value) => Math.max(-120, Math.min(120, value));
        const nextX = x + clip(dx / (scale * 0.004));
        const nextY = y + clip(dy / (scale * 0.004));
        const viewport = qa.page.viewportSize();
        if (nextX < 8 || nextX > viewport.width - 8 || nextY < 8 || nextY > viewport.height - 8)
          break;
        x = nextX;
        y = nextY;
        await movePointer();
        await qa.page.waitForTimeout(85);
      }
    } finally {
      if (session) {
        try {
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } finally {
          await session.detach();
        }
      } else await qa.page.mouse.up({ button: 'right' });
    }
    const after = await pose(qa.page);
    qa.log('camera-look-gesture', {
      attempt,
      target: { yaw, pitch: effective },
      observed: { yaw: after.yaw, pitch: after.pitch, moving: after.moving },
    });
    if (!initial.moving)
      qa.check('look-drag-does-not-start-movement', !after.moving, {
        before: { moving: initial.moving, foot: initial.foot },
        after: { moving: after.moving, foot: after.foot },
      });
    if (converged && within(after)) return after;
  }
  throw Error('Look gesture failed ' + JSON.stringify({ yaw, pitch, pose: await pose(qa.page) }));
}

async function toggle(qa) {
  const before = await pose(qa.page);
  const counter = await countUiClicks(qa.page, qa.touch);
  if (qa.touch) {
    await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
    await qa.page.waitForTimeout(200);
    await qa.checkpoint('touch-menu-' + before.mode);
    await qa.activate(qa.page.getByRole('button', { name: /^Player camera, View:/ }));
  } else {
    await qa.page.locator('#canvas').focus();
    await qa.page.keyboard.press('KeyV');
  }
  await qa.page.waitForTimeout(300);
  const after = await pose(qa.page);
  qa.check('toggle-' + after.mode, after.mode !== before.mode, {
    before: before.mode,
    after: after.mode,
  });
  const clicks = await counter.count();
  await counter.stop();
  qa.log('camera-toggle-inputs', {
    device: qa.touch ? 'touch' : 'desktop',
    pointer: clicks,
    keys: qa.touch ? 0 : 1,
    before: before.mode,
    after: after.mode,
  });
  if (qa.touch)
    qa.check(
      'toggle-is-two-taps',
      clicks === 2 && !(await qa.page.locator('#touch-navigation').isVisible()),
      { clicks }
    );
  return after;
}
async function verticalView(qa, yaw, pitch, name) {
  await look(qa, yaw, pitch);
  await qa.page.waitForTimeout(800);
  const s = await record(qa, name);
  const expected = -Math.sign(pitch),
    f = s.cameraForward;
  qa.check(
    name + '-true-vertical',
    Math.abs(s.pitch - pitch) < 0.0005 && f.y * expected > 0.99999 && Math.hypot(f.x, f.z) < 0.003,
    { pitch: s.pitch, cameraRotation: s.cameraRotation, forward: f }
  );
  return s;
}
async function move(qa, ms = 650, during, distance = 34) {
  if (!qa.touch) {
    await qa.page.keyboard.down('KeyW');
    try {
      await qa.page.waitForTimeout(ms / 2);
      await during?.({ session: null, finger: null });
      await qa.page.waitForTimeout(ms / 2);
    } finally {
      await qa.page.keyboard.up('KeyW');
    }
    return;
  }
  const b = await qa.page.locator('#controller_box_move').boundingBox(),
    x = b.x + b.width / 2,
    y = b.y + b.height / 2,
    c = await qa.page.context().newCDPSession(qa.page);
  try {
    await c.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, id: 1 }],
    });
    await c.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: y - distance, id: 1 }],
    });
    await qa.page.waitForTimeout(ms / 2);
    await during?.({ session: c, finger: { x, y: y - distance, id: 1 } });
    await qa.page.waitForTimeout(ms / 2);
  } finally {
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await c.detach();
  }
}
async function settleSprint(qa, name) {
  const requested = await pose(qa.page);
  qa.check(name + '-requested', requested.moving && requested.forward.sprint, {
    forward: requested.forward,
    speed: requested.speed,
    speedType: requested.speedType,
  });
  // Reach the real threshold while input stays held; never replace speed/ticks.
  await qa.page.waitForFunction(
    async () =>
      (await import('/src/stores/playerStore.ts')).usePlayerStore().selfPlayer?.move.speedType ===
      'Sprint',
    null,
    { timeout: 2000 }
  );
  await qa.page.waitForTimeout(180);
}
async function walking(qa, mode) {
  const before = await pose(qa.page);
  const samples = [before];
  await move(qa, 650, async () => {
    const active = await motionFrame(qa, mode + '-active-walk');
    samples.push(active);
    qa.check(mode + '-active-gait-visible', active.speed > 0 && active.speedType !== 'Idle', {
      speed: active.speed,
      speedType: active.speedType,
      camera: active.camera,
      bones: active.bones,
    });
  });
  await brakingFrames(qa, mode + '-walk-brake', samples);
  await qa.page.waitForTimeout(150);
  const after = await record(qa, mode + '-walking'),
    d = Math.hypot(after.foot.x - before.foot.x, after.foot.z - before.foot.z);
  qa.check(mode + '-movement', d > 0.1, { distance: d, before: before.foot, after: after.foot });
  const sprintFrame = async () => {
    await settleSprint(qa, mode + '-sprint');
    const active = await motionFrame(qa, mode + '-active-sprint');
    samples.push(active);
    qa.check(mode + '-sprint-active', active.speedType === 'Sprint', {
      speed: active.speed,
      speedType: active.speedType,
    });
  };
  if (!qa.touch) {
    await qa.page.keyboard.down('ShiftLeft');
    try {
      await move(qa, 600, sprintFrame);
    } finally {
      await qa.page.keyboard.up('ShiftLeft');
    }
  }
  if (qa.touch) await move(qa, 600, sprintFrame, 50);
  await brakingFrames(qa, mode + '-sprint-brake', samples);
  const j = await pose(qa.page);
  if (qa.touch) await qa.activate(qa.page.getByRole('button', { name: 'Jump', exact: true }));
  else await qa.page.keyboard.press('Space');
  const mid = await motionFrame(qa, mode + '-jump', 225);
  samples.push(mid);
  qa.check(mode + '-jump', !mid.grounded || Math.abs(mid.foot.y - j.foot.y) > 0.05, {
    before: j.foot,
    after: mid.foot,
    grounded: mid.grounded,
  });
  samples.push(await motionFrame(qa, mode + '-jump-late', 150));
  await qa.page.waitForTimeout(1450);
  if (mode === 'first-person-looking-down') {
    if (!qa.touch) await qa.page.keyboard.down('ShiftLeft');
    try {
      await move(
        qa,
        650,
        async ({ session, finger }) => {
          await settleSprint(qa, mode + '-running-jump-sprint');
          const running = await pose(qa.page);
          if (session) {
            const box = await qa.page
              .getByRole('button', { name: 'Jump', exact: true })
              .boundingBox();
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchStart',
              touchPoints: [finger, { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 }],
            });
          } else await qa.page.keyboard.press('Space');
          const jumping = await motionFrame(qa, mode + '-running-jump', 225);
          samples.push(jumping);
          qa.check(
            mode + '-running-jump-active',
            running.speedType === 'Sprint' &&
              jumping.moving &&
              jumping.jumpRunning &&
              !jumping.grounded,
            {
              before: running,
              during: jumping,
              inputs: qa.touch ? 'joystick + Jump fingers' : 'Shift + W + Space',
            }
          );
          samples.push(await motionFrame(qa, mode + '-running-jump-late', 150));
        },
        50
      );
    } finally {
      if (!qa.touch) await qa.page.keyboard.up('ShiftLeft');
    }
    await qa.page.waitForTimeout(1450);
    const landed = await motionFrame(qa, mode + '-running-jump-landed');
    samples.push(landed);
    qa.check(mode + '-running-jump-landed', landed.grounded && !landed.moving, {
      grounded: landed.grounded,
      moving: landed.moving,
      foot: landed.foot,
    });
  }

  if (before.mode === 'first-person') {
    const offset = (s) => ({
      x: s.camera.x - s.eye.x,
      y: s.camera.y - s.eye.y,
      z: s.camera.z - s.eye.z,
    });
    const expected = offset(before);
    const deltas = samples.map((s) => {
      const actual = offset(s);
      return {
        time: s.time,
        distance: Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z),
        pitch: Math.abs(s.cameraRotation.x - before.cameraRotation.x),
        roll: Math.abs(s.cameraRotation.z),
      };
    });
    qa.check(
      mode + '-animation-does-not-move-eye',
      deltas.every((d) => d.distance < 0.003 && d.pitch < 0.0001 && d.roll < 0.0001),
      { expected, deltas }
    );
  }
}
async function collect(qa) {
  const start = await pose(qa.page);
  for (const p of [1.05, 1.2, 1.35, 1.48]) {
    await look(qa, start.yaw, p);
    await qa.page.waitForTimeout(350);
    if ((await pose(qa.page)).actions.some((a) => /Collect Regolith/.test(a.text) && !a.disabled))
      break;
  }
  const target = await pose(qa.page),
    action = target.actions.find((a) => /Collect Regolith/.test(a.text) && !a.disabled);
  qa.check('first-person-ground-target-reachable', !!action, target.actions);
  if (qa.touch)
    await qa.activate(qa.page.getByRole('button', { name: /Collect Regolith/ }).first());
  else await qa.page.keyboard.press('Key' + action.key.toUpperCase());
  await qa.page.waitForTimeout(1900);
  const after = await record(qa, 'first-person-collection'),
    count = (s) =>
      s.inventory.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0);
  qa.check('first-person-collection-output', count(after) > count(start), {
    before: count(start),
    after: count(after),
  });
}
async function reachObservation(qa) {
  const body = await pose(qa.page);
  const target = await qa.page.evaluate(async () => {
    const service = (await import('/src/services/CrosshairService.ts')).default;
    const { collectionReach, toolReach, actionMotionSnapshot } = await import(
      '/src/models/common/character/ToolMotion.ts'
    );
    const World = (await import('/src/models/terrain/WorldManager.ts')).default;
    const players = (await import('/src/stores/playerStore.ts')).usePlayerStore();
    const inv = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
    const hit = service.currentHit,
      mesh = hit?.pickedMesh,
      point = hit?.pickedPoint;
    const foot = window.scene.getMeshByName('playerFoot_' + players.selfPlayerId);
    const ancestry = [];
    for (let node = mesh; node; node = node.parent) ancestry.push(node.name);
    return {
      point: point && { x: point.x, y: point.y, z: point.z },
      globalPoint: point && World.toGlobal(point).asArray(),
      mesh: mesh?.name,
      dropId: mesh?.metadata?.dropId,
      terrain: !!(mesh?.metadata?.isTerrainChunk || mesh?.metadata?.volumetricTerrain),
      horizontalMetres: point && Math.hypot(point.x - foot.position.x, point.z - foot.position.z),
      footHeightDifferenceMetres: point && point.y - foot.position.y,
      reason:
        hit &&
        (inv.loadout.hand?.id === 'shovel'
          ? toolReach(hit)
          : collectionReach(hit, !!mesh?.metadata?.isTerrainChunk)),
      ownBody: ancestry.some((name) =>
        ['characterRoot_', 'characterBody_', 'playerFoot_', 'playerHead_'].some(
          (prefix) => name === prefix + players.selfPlayerId
        )
      ),
      ancestry,
      motion: actionMotionSnapshot(window.scene),
    };
  });
  return { ...body, target };
}
async function reachTerrainHeight(qa, globalPoint) {
  return qa.page.evaluate(async (point) => {
    const World = (await import('/src/models/terrain/WorldManager.ts')).default;
    const { pickWorldRay } = await import('/src/models/terrain/TerrainRayPicker.ts');
    const camera = window.scene.activeCamera,
      V = camera.position.constructor,
      R = camera.getForwardRay().constructor;
    const local = World.toEngine(V.FromArray(point));
    const hit = pickWorldRay(
      window.scene,
      new R(local.add(new V(0, 8, 0)), new V(0, -1, 0), 16),
      (mesh) =>
        !!(mesh.metadata?.isTerrainChunk || mesh.metadata?.volumetricTerrain) &&
        mesh.isEnabled() &&
        mesh.isVisible
    );
    return hit?.pickedPoint?.y ?? null;
  }, globalPoint);
}
async function reachFrame(qa, name) {
  const observed = await reachObservation(qa);
  observed.captureStartedAt = await qa.page.evaluate(() => performance.now());
  await qa.page.screenshot({ path: path.join(qa.out, name + '.png') });
  observed.captureFinishedAt = await qa.page.evaluate(() => performance.now());
  await fs.writeFile(path.join(qa.out, name + '.json'), JSON.stringify(observed, null, 2));
  qa.log('reach-frame', { name, observed });
  return observed;
}
async function prepareReachFixture(qa) {
  const fixture = await qa.page.evaluate(async () => {
    const WorldDropService = (await import('/src/services/WorldDropService.ts')).default;
    const players = (await import('/src/stores/playerStore.ts')).usePlayerStore();
    const foot = window.scene.getMeshByName('playerFoot_' + players.selfPlayerId);
    const piles = [];
    for (const dx of [2, -2]) {
      const point = foot.position.clone().addInPlaceFromFloats(dx, 0, 0);
      const sample = window.terrainManager.sampleHeightAtEngine(point.x, point.z);
      if (!sample) throw Error('Prepared pickup ground is not loaded');
      point.y = sample.y;
      const root = WorldDropService.spawnOreDrop(window.scene, point, 'iron_ore', 1);
      if (!root) throw Error('Prepared loose pickup failed');
      piles.push({
        id: root.metadata.dropId,
        quantity: 1,
        item: 'iron_ore',
        position: root.position.asArray(),
        horizontalMetres: Math.hypot(
          root.position.x - foot.position.x,
          root.position.z - foot.position.z
        ),
      });
    }
    return { piles, foot: foot.position.asArray() };
  });
  qa.log('declared-pre-play-reach-fixture', fixture);
  qa.note(
    'Reach-only setup assistance: one shovel granted in fixture inventory, not initially equipped; two one-unit Iron Ore overflow piles spawned on sampled natural ground at ±2m before trusted controls. No further grants, spawns, relocation, teleport or clock changes occur. Scoop, pickup and Dig use ordinary inputs; prepared feature evidence, not funded progression.'
  );
  return fixture;
}
async function seekReach(qa, yaw, distance, name) {
  let lo = 0.2,
    hi = VERTICAL,
    current;
  for (let step = 0; step < 12; step++) {
    const pitch = (lo + hi) / 2;
    await look(qa, yaw, pitch);
    await qa.page.waitForTimeout(170);
    current = await reachObservation(qa);
    const d = current.target.horizontalMetres;
    if (current.target.terrain && Number.isFinite(d) && Math.abs(d - distance) < 0.035) break;
    if (!current.target.terrain || !Number.isFinite(d) || d > distance) lo = pitch;
    else hi = pitch;
  }
  qa.check(
    name + '-actual-terrain-distance',
    current.target.terrain && Math.abs(current.target.horizontalMetres - distance) < 0.07,
    { desiredMetres: distance, observed: current.target }
  );
  return current;
}
async function setReachTool(qa, wield) {
  const equipment = await qa.page.evaluate(async () => {
    const inventory = (await import('/src/stores/inventoryStore.ts')).useInventoryStore();
    const shovel = inventory.items.find((item) => item.id === 'shovel');
    return { position: shovel?.position, hand: inventory.loadout.hand?.id };
  });
  if (!wield || equipment.position?.type === 'hotbar') {
    const index = wield ? equipment.position.index : -1;
    if (qa.touch) {
      const field = qa.page.locator('.hotbar-container:not(.inventory-mode)');
      const slot =
        index < 0
          ? field.getByRole('button', { name: 'Empty hands (0)', exact: true })
          : field.locator('.hotbar-slot[data-inventory-index="' + index + '"]');
      const box = await slot.boundingBox();
      const safe = await qa.page.evaluate(
        ({ x, y }) => !document.elementFromPoint(x, y)?.closest('.remove-item-btn'),
        { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      );
      qa.check('field-hotbar-centre-target', safe && box.width >= 44 && box.height >= 44, {
        box,
        safe,
      });
      await qa.activate(slot);
    } else await qa.page.keyboard.press(index < 0 ? 'Digit0' : 'Digit' + (index + 1));
    await qa.page.waitForFunction(
      async (expected) =>
        ((await import('/src/stores/inventoryStore.ts')).useInventoryStore().loadout.hand?.id ===
          'shovel') ===
        expected,
      wield
    );
    qa.log('reach-primary-field-equipment', {
      wield,
      index,
      input: qa.touch ? 'one native field hotbar centre tap' : 'one native digit key',
      skippedInventoryDetour: true,
    });
    qa.check(
      'reach-primary-field-equipment-confirmed',
      ((await pose(qa.page)).loadout === 'shovel') === wield,
      equipment
    );
    return;
  }
  if (qa.touch) {
    await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
    await qa.activate(
      qa.page.locator('#touch-navigation').getByRole('button', { name: 'Inventory', exact: true })
    );
  } else await qa.page.keyboard.press('KeyI');
  const panel = qa.page.locator('.inventory-panel');
  await panel.waitFor();
  if (wield) {
    const backpack = panel
      .locator('.inventory-slot')
      .filter({ has: qa.page.locator('[data-item-id="shovel"]') })
      .first();
    if (await backpack.count()) {
      await qa.activate(backpack);
      await qa.activate(panel.getByRole('button', { name: 'Wield', exact: true }));
    } else throw Error('Expected backpack shovel before initial Inventory Wield');
  } else await qa.activate(panel.getByRole('button', { name: /^Unequip .*Shovel$/i }));
  await qa.page.waitForFunction(
    async (wield) =>
      ((await import('/src/stores/inventoryStore.ts')).useInventoryStore().loadout.hand?.id ===
        'shovel') ===
      wield,
    wield
  );
  await qa.activate(panel.getByRole('button', { name: 'Close inventory', exact: true }));
  await panel.waitFor({ state: 'hidden' });
  await qa.page.locator('#canvas').focus();
  qa.check(
    'reach-ordinary-inventory-' + (wield ? 'wield' : 'unequip'),
    ((await pose(qa.page)).loadout === 'shovel') === wield,
    null
  );
}
const regolithCount = (state) =>
  state.inventory.filter((i) => i.id === 'regolith').reduce((n, i) => n + i.quantity, 0);
async function beginReachTrace(qa) {
  await qa.page.evaluate(async () => {
    const players = (await import('/src/stores/playerStore.ts')).usePlayerStore();
    const view = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore();
    const service = (await import('/src/services/CrosshairService.ts')).default;
    const head = window.scene.getMeshByName('playerHead_' + players.selfPlayerId);
    const root = window.scene.getMeshByName('characterRoot_' + players.selfPlayerId);
    const frames = [];
    const token = window.scene.onAfterRenderObservable.add(() => {
      const motion = window.__GAME_DEBUG__.getActionMotion();
      if (!motion || frames.length >= 200) return;
      const c = window.scene.activeCamera;
      frames.push({
        time: performance.now(),
        motion,
        mode: view.mode,
        rootEnabled: root.isEnabled(),
        eyeOffset: {
          x: c.globalPosition.x - head.position.x,
          y: c.globalPosition.y - head.position.y,
          z: c.globalPosition.z - head.position.z,
        },
        headPitch: head.rotation.x,
        targetMesh: service.currentHit?.pickedMesh?.name,
        camera: { x: c.position.x, y: c.position.y, z: c.position.z },
        rotation: { x: c.rotation.x, y: c.rotation.y, z: c.rotation.z },
      });
    });
    window.__qaReachTrace = { frames, token };
  });
}
async function finishReachTrace(qa, name, expected) {
  const frames = await qa.page.evaluate(() => {
    const trace = window.__qaReachTrace;
    window.scene.onAfterRenderObservable.remove(trace.token);
    delete window.__qaReachTrace;
    return trace.frames;
  });
  await fs.writeFile(
    path.join(qa.out, name + '-rendered-motion.json'),
    JSON.stringify(frames, null, 2)
  );
  qa.check(
    name + '-rendered-contact-policy',
    expected ? frames.some((f) => f.motion.contactDue) : frames.length === 0,
    {
      expectedContact: expected,
      frames: frames.length,
      phases: [...new Set(frames.map((f) => f.motion.phase))],
      contactFrames: frames.filter((f) => f.motion.contactDue).length,
    }
  );
  if (frames.length) {
    const initial = frames[0];
    const maxPitchDrift = Math.max(...frames.map((f) => Math.abs(f.headPitch - initial.headPitch)));
    const maxRoll = Math.max(...frames.map((f) => Math.abs(f.rotation.z)));
    qa.check(
      name + '-rendered-body-and-aim',
      frames.every((f) => f.rootEnabled) && maxPitchDrift < 0.001 && maxRoll < 0.001,
      { maxPitchDrift, maxRoll }
    );
    if (initial.mode === 'first-person') {
      const offset = initial.eyeOffset;
      const maxEyeDrift = Math.max(
        ...frames.map((f) =>
          Math.hypot(f.eyeOffset.x - offset.x, f.eyeOffset.y - offset.y, f.eyeOffset.z - offset.z)
        )
      );
      qa.check(name + '-rendered-eye-mount', maxEyeDrift < 0.003, {
        frames: frames.length,
        maxEyeDriftMetres: maxEyeDrift,
      });
    }
  }
  return frames;
}
async function reachAction(qa, name, expected) {
  const before = await reachFrame(qa, name + '-before');
  const action = before.actions.find((a) => a.key === 'F');
  const terrainBefore = before.target.terrain
    ? await reachTerrainHeight(qa, before.target.globalPoint)
    : null;
  qa.check(
    name + '-offered-policy',
    !!action && !!action.disabled === !expected && !before.target.ownBody,
    { action, target: before.target, expectedEnabled: expected }
  );
  await beginReachTrace(qa);
  if (qa.touch) {
    const button = qa.page
      .getByRole('button', { name: new RegExp(action.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
      .first();
    if (expected) await qa.activate(button);
    else {
      const box = await button.boundingBox();
      if (!box) throw Error('Blocked ground action is not visible');
      await qa.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    }
  } else await qa.page.keyboard.press('KeyF');
  const frames = [];
  if (expected) {
    await qa.page.waitForFunction(() => !!window.__GAME_DEBUG__.getActionMotion(), null, {
      timeout: 1500,
    });
    for (const delay of [50, 120, 150]) {
      await qa.page.waitForTimeout(delay);
      frames.push(await reachFrame(qa, name + '-motion-' + frames.length));
    }
  }
  await qa.page.waitForTimeout(1500);
  const after = await reachFrame(qa, name + '-after');
  await finishReachTrace(qa, name, expected);
  if (before.target.terrain) {
    const terrainAfter = await reachTerrainHeight(qa, before.target.globalPoint);
    after.terrainReceipt = {
      globalPoint: before.target.globalPoint,
      beforeY: terrainBefore,
      afterY: terrainAfter,
    };
    qa.check(
      name + '-terrain-outcome',
      Number.isFinite(terrainBefore) &&
        Number.isFinite(terrainAfter) &&
        (expected
          ? terrainAfter < terrainBefore - 0.0001
          : Math.abs(terrainAfter - terrainBefore) < 0.0001),
      after.terrainReceipt
    );
  }
  qa.check(
    name + '-inventory-outcome',
    expected
      ? regolithCount(after) > regolithCount(before)
      : regolithCount(after) === regolithCount(before),
    { before: regolithCount(before), after: regolithCount(after), expectedEnabled: expected }
  );
  qa.check(name + '-grounded-recovery', after.grounded && !after.moving && !after.target.motion, {
    grounded: after.grounded,
    moving: after.moving,
    motion: after.target.motion,
  });
  if (expected) {
    const offset = (s) => ({
      x: s.camera.x - s.eye.x,
      y: s.camera.y - s.eye.y,
      z: s.camera.z - s.eye.z,
    });
    const base = offset(before),
      deltas = frames.map((s) => {
        const now = offset(s);
        return {
          time: s.time,
          motion: s.target.motion,
          pitch: Math.abs(s.pitch - before.pitch),
          roll: Math.abs(s.cameraRotation.z),
          offsetMetres: Math.hypot(now.x - base.x, now.y - base.y, now.z - base.z),
          ownBodyTarget: s.target.ownBody,
        };
      });
    qa.check(
      name + '-animation-observed',
      frames.some((s) => s.target.motion),
      deltas
    );
    qa.check(
      name + '-aim-stays-stable',
      deltas.every((d) => d.pitch < 0.001 && d.roll < 0.001 && !d.ownBodyTarget),
      deltas
    );
    if (before.mode === 'first-person')
      qa.check(
        name + '-body-mounted-eye',
        deltas.every((d) => d.offsetMetres < 0.003),
        deltas
      );
  }
  return after;
}
async function pickupReach(qa, pile, name, reach) {
  const before = await pose(qa.page);
  for (let attempt = 0; attempt < 12; attempt++) {
    const target = await qa.page.evaluate((id) => {
      const root = window.scene.getTransformNodeByName(id) ?? window.scene.getMeshByName(id);
      if (!root) return null;
      const p = root.getHierarchyBoundingVectors();
      return { x: (p.min.x + p.max.x) / 2, y: (p.min.y + p.max.y) / 2, z: (p.min.z + p.max.z) / 2 };
    }, pile.id);
    if (!target) throw Error('Prepared pickup disappeared before player input');
    const s = await pose(qa.page),
      dx = target.x - s.camera.x,
      dz = target.z - s.camera.z;
    await look(qa, Math.atan2(dx, dz), -Math.atan2(target.y - s.camera.y, Math.hypot(dx, dz)));
    await qa.page.waitForTimeout(200);
    const observed = await reachObservation(qa);
    if (
      observed.target.dropId === pile.id &&
      !observed.actions.find((a) => a.key === 'F')?.disabled
    )
      break;
    if (Math.hypot(target.x - s.foot.x, target.z - s.foot.z) > reach - 0.1) await move(qa, 220);
  }
  const start = await reachFrame(qa, name + '-before'),
    action = start.actions.find((a) => a.key === 'F');
  qa.check(
    name + '-actual-loose-target',
    start.target.dropId === pile.id && !start.target.ownBody && !!action && !action.disabled,
    { target: start.target, action }
  );
  await beginReachTrace(qa);
  if (qa.touch)
    await qa.activate(qa.page.getByRole('button', { name: /Pick up Iron Ore/ }).first());
  else await qa.page.keyboard.press('KeyF');
  await qa.page.waitForFunction(() => !!window.__GAME_DEBUG__.getActionMotion(), null, {
    timeout: 1500,
  });
  await qa.page.waitForTimeout(180);
  await reachFrame(qa, name + '-motion');
  await qa.page.waitForTimeout(1500);
  const after = await reachFrame(qa, name + '-after'),
    count = (s) =>
      s.inventory.filter((i) => i.id === 'iron_ore').reduce((n, i) => n + i.quantity, 0);
  await finishReachTrace(qa, name, true);
  qa.check(name + '-pickup-output', count(after) - count(before) === pile.quantity, {
    before: count(before),
    after: count(after),
    declaredPile: pile,
  });
  qa.check(
    name + '-pile-consumed',
    await qa.page.evaluate(
      (id) => !window.scene.getTransformNodeByName(id) && !window.scene.getMeshByName(id),
      pile.id
    ),
    pile.id
  );
}
async function runReachVariant(qa, options, fixture) {
  const terrainReceipts = [];
  const reach = Number(options['collection-reach']),
    toolReach = Number(options['tool-reach']),
    comfortable = Number(options['comfortable-reach']);
  if (
    ![reach, toolReach, comfortable].every((n) => Number.isFinite(n) && n > 0) ||
    comfortable >= Math.min(reach, toolReach)
  )
    throw Error(
      'Reach variant requires explicit --collection-reach, --tool-reach and --comfortable-reach for the final intended policy'
    );
  qa.log('reach-acceptance-policy', {
    collectionReachMetres: reach,
    toolReachMetres: toolReach,
    comfortableMetres: comfortable,
    nearFootCollection: 'enabled',
    nearFootTool: options['tool-near'] === 'enabled' ? 'enabled' : 'blocked',
  });
  for (let mode = 0; mode < 2; mode++) {
    const label = mode ? 'first-person' : 'third-person';
    const yaw = (await pose(qa.page)).yaw;
    await verticalView(qa, yaw, -VERTICAL, label + '-reach-up');
    await verticalView(qa, yaw, VERTICAL, label + '-reach-down');
    const near = await reachObservation(qa);
    qa.check(
      label + '-exact-down-real-target',
      near.target.terrain &&
        near.target.horizontalMetres < (mode ? 0.45 : reach) &&
        !near.target.ownBody,
      near.target
    );
    terrainReceipts.push(
      (await reachAction(qa, label + '-scoop-' + (mode ? 'near-foot' : 'vertical-offset'), true))
        .terrainReceipt
    );
    for (const [name, d, expected] of [
      ['comfortable', comfortable, true],
      ['inside-boundary', reach - 0.1, true],
      ['outside-boundary', reach + 0.18, false],
    ]) {
      await seekReach(qa, yaw, d, label + '-scoop-' + name);
      const result = await reachAction(qa, label + '-scoop-' + name, expected);
      if (expected) terrainReceipts.push(result.terrainReceipt);
    }
    await pickupReach(qa, fixture.piles[mode], label + '-loose-pickup', reach);
    await setReachTool(qa, true);
    const toolYaw = (await pose(qa.page)).yaw;
    await look(qa, toolYaw, VERTICAL);
    await qa.page.waitForTimeout(300);
    const nearTool = await reachAction(
      qa,
      label + '-dig-' + (mode ? 'near-foot' : 'vertical-offset'),
      mode ? options['tool-near'] === 'enabled' : true
    );
    if (!mode || options['tool-near'] === 'enabled') terrainReceipts.push(nearTool.terrainReceipt);
    for (const [name, d, expected] of [
      ['comfortable', comfortable, true],
      ['inside-boundary', toolReach - 0.1, true],
      ['outside-boundary', toolReach + 0.18, false],
    ]) {
      await seekReach(qa, toolYaw, d, label + '-dig-' + name);
      const result = await reachAction(qa, label + '-dig-' + name, expected);
      if (expected) terrainReceipts.push(result.terrainReceipt);
    }
    await setReachTool(qa, false);
    if (!mode) await toggle(qa);
  }
  await look(qa, (await pose(qa.page)).yaw, 0.15);
  await record(qa, 'reach-selected-for-reload');
  for (const receipt of terrainReceipts)
    receipt.savedY = await reachTerrainHeight(qa, receipt.globalPoint);
  qa.log('reach-final-terrain-receipts', { receipts: terrainReceipts });
  return terrainReceipts;
}

// A separate ordinary-control repeat exposes close-squat anatomy from the side.
// Camera motion is intentional here; this is not an eye-mount stability trial.
async function inspectNearRepeat(qa, originalYaw, prior) {
  const before = await reachFrame(qa, 'near-side-repeat-before');
  const offered = before.actions.find((a) => a.key === 'F');
  qa.check('near-side-repeat-offered', !!offered && !offered.disabled, before);
  await beginReachTrace(qa);
  let frames;
  try {
    const scale = await qa.page.evaluate(() => window.average || 1);
    await qa.page.mouse.move(400, 650);
    await qa.page.mouse.down({ button: 'right' });
    try {
      await qa.page.keyboard.press('KeyF');
      await qa.page.keyboard.press('KeyV');
      await qa.page.mouse.move(400 + 0.9 / (scale * 0.004), 650 - 1.12 / (scale * 0.004), {
        steps: 4,
      });
    } finally {
      await qa.page.mouse.up({ button: 'right' });
    }
    qa.log('near-side-inspection-inputs', {
      keys: ['F', 'V'],
      rightDrag: 1,
      extraInspection: true,
      intent: 'repeat same near-ground action, view body obliquely during fixed-target stroke',
    });
    await reachFrame(qa, 'near-side-repeat-motion-0');
    await qa.page.waitForTimeout(170);
    await reachFrame(qa, 'near-side-repeat-motion-1');
    await qa.page.waitForTimeout(1500);
  } finally {
    frames = await qa.page.evaluate(() => {
      const q = window.__qaReachTrace;
      window.scene.onAfterRenderObservable.remove(q.token);
      delete window.__qaReachTrace;
      return q.frames;
    });
    await fs.writeFile(
      path.join(qa.out, 'near-side-repeat-rendered-motion.json'),
      JSON.stringify(frames, null, 2)
    );
  }
  const after = await reachFrame(qa, 'near-side-repeat-after');
  const contacts = frames.filter((f) => f.motion.contactDue);
  qa.check(
    'near-side-repeat-contact-output',
    contacts.length > 0 && regolithCount(after) > regolithCount(prior),
    {
      before: regolithCount(prior),
      after: regolithCount(after),
      contactFrames: contacts.length,
      observedCameraModes: [...new Set(frames.map((f) => f.mode))],
      targets: frames.map((f) => f.motion.target),
    }
  );
  qa.check(
    'near-side-contact-oblique-perspective',
    contacts.some((f) => f.mode === 'third-person' && f.headPitch < 1.1),
    { contacts }
  );
  await qa.page.keyboard.press('KeyV');
  await qa.page.waitForTimeout(300);
  await look(qa, originalYaw, VERTICAL);
  const restored = await reachFrame(qa, 'near-side-restored-first-person');
  qa.check(
    'near-side-first-person-restored',
    restored.mode === 'first-person' && !restored.moving,
    restored
  );
  qa.log('near-side-inspection-restore-inputs', {
    keys: ['V'],
    look: 'trusted right drag',
    extraInspection: true,
  });
}

async function runReachDiagnostic(qa, options) {
  if (!qa.resumed || qa.touch)
    throw Error('Diagnostic requires a cloned checkpoint and desktop profile');
  const reference = JSON.parse(await fs.readFile(options['diagnostic-reference'], 'utf8'));
  const original = JSON.parse(await fs.readFile(options['diagnostic-pose'], 'utf8'));
  await fs.writeFile(
    path.join(qa.out, 'diagnostic-reference.json'),
    JSON.stringify(reference, null, 2)
  );
  await fs.writeFile(
    path.join(qa.out, 'diagnostic-original-pose.json'),
    JSON.stringify(original, null, 2)
  );
  qa.note(
    'Read-only near-Scoop diagnostic on a cloned06 checkpoint. Normal look/W recover the saved geographical foot vicinity, then ordinary F attempts one Scoop. No grants, spawns, teleport, player/store/camera/clock overrides. Browser pointer capture assistance is declared separately. A reproduced known miss is diagnostic evidence, not reach acceptance.'
  );
  await qa.page.locator('#canvas').focus();
  await qa.page.keyboard.press('Digit0');
  await qa.page.waitForFunction(
    async () => !(await import('/src/stores/inventoryStore.ts')).useInventoryStore().loadout.hand
  );
  qa.log('diagnostic-restore-bare-hand', { input: 'trusted Digit0', keys: 1 });
  const destination = reference.geographicPlayer;
  let arrived = false,
    last;
  for (let step = 0; step < 80; step++) {
    const delta = await qa.page.evaluate(async (goal) => {
      const World = (await import('/src/models/terrain/WorldManager.ts')).default;
      const players = (await import('/src/stores/playerStore.ts')).usePlayerStore();
      const foot = window.scene.getMeshByName('playerFoot_' + players.selfPlayerId),
        V = foot.position.constructor;
      const desired = World.toEngine(new V(goal.x, goal.y, goal.z));
      return {
        x: desired.x - foot.position.x,
        z: desired.z - foot.position.z,
        foot: foot.position.asArray(),
        desired: desired.asArray(),
      };
    }, destination);
    const distance = Math.hypot(delta.x, delta.z);
    last = { ...delta, distance };
    if (distance < 0.008) {
      arrived = true;
      break;
    }
    await look(qa, Math.atan2(delta.x, delta.z), 0.15);
    await move(qa, distance > 0.5 ? 170 : distance > 0.15 ? 90 : distance > 0.04 ? 50 : 25);
    await qa.page.waitForTimeout(90);
  }
  qa.check('diagnostic-reached-saved-vicinity-by-controls', arrived, last);
  await look(qa, original.yaw, VERTICAL);
  await qa.page.waitForTimeout(400);
  const before = await reachFrame(qa, 'diagnostic-before');
  qa.log('diagnostic-original-comparison', {
    originalFoot: reference.geographicPlayer,
    originalTarget: original.target,
    originalYaw: original.yaw,
    observed: before,
  });
  const action = before.actions.find((a) => a.key === 'F');
  qa.check('diagnostic-first-person-restored', before.mode === 'first-person', before.mode);
  qa.check(
    'diagnostic-offered-near-ground',
    before.target.terrain && !before.target.ownBody && !!action && !action.disabled,
    { action, target: before.target }
  );
  await qa.page.evaluate(async () => {
    const players = (await import('/src/stores/playerStore.ts')).usePlayerStore();
    const root = window.scene.getMeshByName('characterRoot_' + players.selfPlayerId);
    const foot = window.scene.getMeshByName('playerFoot_' + players.selfPlayerId);
    const body = window.scene.getMeshByName('characterBody_' + players.selfPlayerId);
    const skeleton = root.getChildMeshes().find((mesh) => mesh.skeleton)?.skeleton;
    const V = root.position.constructor;
    const palm = (side) => {
      const bone = skeleton.bones.find((b) => b.name.endsWith(':' + side + 'Hand'));
      return V.TransformCoordinates(
        new V(side === 'Right' ? -0.712 : 0.712, 1.335, -0.014),
        bone
          .getAbsoluteInverseBindMatrix()
          .multiply(bone.getTransformNode().computeWorldMatrix(true))
      ).asArray();
    };
    const frames = [];
    const token = window.scene.onAfterRenderObservable.add(() => {
      const motion = window.__GAME_DEBUG__.getActionMotion();
      if (!motion || frames.length >= 240) return;
      const chassis = root.getChildMeshes().find((mesh) => mesh.name === 'Terr-A chassis');
      frames.push({
        time: performance.now(),
        motion,
        root: {
          position: root.position.asArray(),
          absolute: root.getAbsolutePosition().asArray(),
          rotation: root.rotation.asArray(),
          quaternion: root.rotationQuaternion?.asArray(),
          scale: root.scaling.asArray(),
        },
        foot: {
          position: foot.position.asArray(),
          extendY: foot.getBoundingInfo().boundingBox.extendSizeWorld.y,
        },
        body: { position: body.position.asArray(), rotation: body.rotation.asArray() },
        ik: {
          pelvisOffsetY: root.metadata?.ikController?.getPelvisOffsetY(),
          debug: root.metadata?.ikController?.getDebugState(),
        },
        frame: chassis?.metadata?.frame,
        rightPalm: palm('Right'),
        leftPalm: palm('Left'),
        animations: window.scene.animationGroups
          .filter((g) => g.isPlaying)
          .map((g) => ({
            name: g.name,
            weight: g.weight,
            speedRatio: g.speedRatio,
            animatables: g.animatables.map((a) => ({
              weight: a.weight,
              masterFrame: a.masterFrame,
            })),
          })),
      });
    });
    window.__qaNearDiagnostic = { frames, token };
  });
  try {
    await qa.page.keyboard.press('KeyF');
    for (const delay of [70, 130, 150]) {
      await qa.page.waitForTimeout(delay);
      await reachFrame(qa, 'diagnostic-motion-' + delay);
    }
    await qa.page.waitForTimeout(1400);
  } finally {
    const frames = await qa.page.evaluate(() => {
      const q = window.__qaNearDiagnostic;
      window.scene.onAfterRenderObservable.remove(q.token);
      delete window.__qaNearDiagnostic;
      return q.frames;
    });
    await fs.writeFile(
      path.join(qa.out, 'diagnostic-rendered-geometry.json'),
      JSON.stringify(frames, null, 2)
    );
    qa.log('diagnostic-geometry-captured', {
      frames: frames.length,
      maxLoad: Math.max(0, ...frames.map((f) => f.motion.load)),
      contactFrames: frames.filter((f) => f.motion.contactDue).length,
    });
  }
  const after = await reachFrame(qa, 'diagnostic-after');
  const frames = JSON.parse(
    await fs.readFile(path.join(qa.out, 'diagnostic-rendered-geometry.json'), 'utf8')
  );
  const peak = frames.reduce(
    (best, f) => (!best || f.motion.load > best.motion.load ? f : best),
    null
  );
  qa.check('diagnostic-readonly-contact-geometry-present', !!peak?.motion.contactPose, { peak });
  const observed = {
    before: regolithCount(before),
    after: regolithCount(after),
    contactFrames: frames.filter((f) => f.motion.contactDue).length,
    maxLoad: peak.motion.load,
    peak,
  };
  qa.log('near-scoop-contact-observation', {
    expected: options['diagnostic-expected'] ?? 'known-miss',
    ...observed,
  });
  const expectedSuccess = options['diagnostic-expected'] === 'success';
  qa.check(
    expectedSuccess ? 'near-scoop-contact-and-output' : 'known-near-scoop-miss-reproduced',
    expectedSuccess
      ? observed.after > observed.before && observed.contactFrames > 0
      : observed.before === observed.after && observed.contactFrames === 0,
    observed
  );
  if (expectedSuccess) await inspectNearRepeat(qa, original.yaw, after);
}

export default function scenario(options = {}) {
  let reachTerrain = [];
  return {
    mode: 'fixture',
    hypothesis:
      options.variant === 'reach-diagnostic'
        ? options['diagnostic-expected'] === 'success'
          ? 'The revised near-field pose makes contact and awards normal Scoop output on the preserved cloned checkpoint while recording read-only root/IK/skin telemetry.'
          : 'On a preserved cloned checkpoint, ordinary first-person near-ground F reproduces the known offered-but-missed Scoop and captures read-only contact, root, IK, skin and animation measurements without simulation mutation.'
        : options.variant === 'reach'
          ? 'Both camera modes target natural ground and declared loose ore through the visible own-body model: near-foot and comfortable collection succeeds, final inside/outside reach boundaries are enforced, rendered contact gates inventory/terrain output, stable aim recovers and reload retains the outputs.'
          : 'First-person camera stays body mounted through full look, walking, jumping and collection on natural Mars terrain; switching, construction recovery and reload retain playable views.',
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [
      { name: 'compact', blueprint: 'storage_depot_01', x: 10, z: 12, yaw: 0 },
      { name: 'rotated', blueprint: 'storage_depot_01', x: 18, z: 12, yaw: 90 },
      { name: 'separated', blueprint: 'storage_depot_01', x: -24, z: 14, yaw: 180 },
    ],
    inventory: options.variant === 'reach' ? { shovel: 1 } : {},
    timeout: options.variant === 'reach-diagnostic' ? 90000 : 420000,
    async run(qa) {
      const reachFixture = options.variant === 'reach' ? await prepareReachFixture(qa) : null;
      if (!qa.touch)
        qa.note(
          'Declared browser-only assistance: document.exitPointerLock releases headless pointer capture before trusted right-drag controls when needed. Player/store/camera transforms and clocks are untouched; native Escape behavior is not proven.'
        );
      qa.note(
        options.variant === 'reach'
          ? 'Prepared reach trial with the setup-only shovel and two one-unit ore piles declared above. No terrain assistance, teleports, simulation ticks or clock overrides. Desktop V/right-drag/F and inventory; touch menu/CDP look/joystick/action buttons and inventory. No funded progression claim.'
          : 'Prepared camera trial: seeded natural-terrain location and three visual-anchor depots, no resource grants, terrain assistance, teleports or clock overrides. No funded progression claim. Desktop V/right-drag/W/Shift/Space. Touch menu taps, CDP finger drags, joystick and Jump.'
      );
      if (options.variant === 'reach-diagnostic') {
        await runReachDiagnostic(qa, options);
        return;
      }
      await navigationEvidence(qa);
      if (options.variant === 'navigation') {
        qa.check(
          'navigation-input-returns-to-world',
          !(await qa.page.locator('#touch-navigation').isVisible()),
          {}
        );
        return;
      }
      await qa.view('overview');
      await qa.checkpoint('colony-overview');
      await qa.view('orbit');
      await qa.checkpoint('colony-oblique');
      await qa.walk();
      const entry = await record(qa, 'third-person-entry');
      qa.check('default-third-person', entry.mode === 'third-person', entry.mode);
      const yaw = entry.yaw;
      if (options.variant === 'reach') {
        reachTerrain = await runReachVariant(qa, options, reachFixture);
        return;
      }
      if (options.variant === 'gait') {
        await look(qa, yaw, 1.25);
        await walking(qa, 'third-person');
        await toggle(qa);
        await verticalView(qa, yaw, VERTICAL, 'first-person-body-down');
        await walking(qa, 'first-person-looking-down');
        await look(qa, yaw, 0.15);
        await walking(qa, 'first-person');
        await record(qa, 'first-person-selected-for-reload');
        return;
      }
      await verticalView(qa, yaw, -VERTICAL, 'third-person-up');
      await verticalView(qa, yaw, VERTICAL, 'third-person-down');
      await look(qa, yaw - 1, 0.1);
      await record(qa, 'third-person-left');
      await look(qa, yaw + 1, 0.1);
      await record(qa, 'third-person-right');
      await look(qa, yaw, 0.12);
      await walking(qa, 'third-person');
      await toggle(qa);
      const fp = await record(qa, 'first-person-entry');
      qa.check(
        'first-person-eye-mounted',
        Math.hypot(fp.camera.x - fp.eye.x, fp.camera.z - fp.eye.z) < 0.5 &&
          Math.abs(fp.camera.y - fp.eye.y) < 0.8,
        fp
      );
      const turn = (await pose(qa.page)).yaw;
      await verticalView(qa, turn, -VERTICAL, 'first-person-up');
      await look(qa, turn, Math.PI / 3);
      await record(qa, 'first-person-body-sixty-down');
      await verticalView(qa, turn, VERTICAL, 'first-person-body-down');
      await walking(qa, 'first-person-looking-down');
      await look(qa, turn - 1.1, 0.12);
      await record(qa, 'first-person-left');
      await look(qa, turn + 1.1, 0.12);
      await record(qa, 'first-person-right');
      await look(qa, turn, 0.15);
      await walking(qa, 'first-person');
      await collect(qa);
      await look(qa, (await pose(qa.page)).yaw, 0.1);
      await qa.world();
      const drone = await pose(qa.page);
      qa.check(
        'construction-camera-owns-view',
        drone.cameraName === 'construction-view',
        drone.cameraName
      );
      await qa.page.keyboard.press('KeyV');
      const protectedMode = await pose(qa.page);
      qa.check(
        'camera-key-does-not-switch-drone',
        protectedMode.mode === 'first-person' && protectedMode.cameraName === 'construction-view',
        protectedMode
      );
      await qa.walk();
      const restored = await record(qa, 'first-person-return-from-drone');
      qa.check(
        'first-person-restored-after-drone',
        restored.mode === 'first-person' && restored.cameraName === 'player',
        restored
      );
      if (qa.touch) {
        await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
        await qa.activate(qa.page.getByRole('button', { name: 'Open orbital atlas', exact: true }));
      } else await qa.page.keyboard.press('KeyM');
      await qa.page.locator('.orbital-map[data-transitioning="false"]').waitFor();
      await qa.checkpoint('first-person-atlas');
      await qa.activate(qa.page.getByRole('button', { name: 'Close atlas', exact: true }));
      await qa.page.locator('.orbital-map').waitFor({ state: 'hidden' });
      const fromAtlas = await record(qa, 'first-person-return-from-atlas');
      qa.check(
        'first-person-restored-after-atlas',
        fromAtlas.mode === 'first-person' && fromAtlas.cameraName === 'player',
        fromAtlas
      );
      await toggle(qa);
      await look(qa, (await pose(qa.page)).yaw, 0.15);
      await record(qa, 'third-person-restored');
      await toggle(qa);
      await record(qa, 'first-person-selected-for-reload');
    },
    async afterReload(qa, before, after) {
      if (options.variant === 'reach-diagnostic') {
        qa.note(
          'Automatic diagnostic reload retains structural checks; no full reach acceptance is claimed.'
        );
        return;
      }
      if (options.variant === 'navigation') {
        await navigationEvidence(qa);
        return;
      }
      if (options.variant === 'reach') {
        const terrainReload = [];
        for (const receipt of reachTerrain)
          terrainReload.push({
            ...receipt,
            reloadedY: await reachTerrainHeight(qa, receipt.globalPoint),
          });
        qa.check(
          'reach-modified-terrain-survives-reload',
          terrainReload.length > 0 &&
            terrainReload.every(
              (r) => Number.isFinite(r.reloadedY) && Math.abs(r.reloadedY - r.savedY) < 0.02
            ),
          terrainReload
        );
        qa.check(
          'reach-resource-output-survives-reload',
          regolithCount(before) === regolithCount(after),
          { before: regolithCount(before), after: regolithCount(after) }
        );
        const counts = (state) => {
          const result = {};
          for (const item of state.inventory)
            result[item.id] = (result[item.id] ?? 0) + item.quantity;
          return Object.entries(result).sort(([a], [b]) => a.localeCompare(b));
        };
        qa.check(
          'reach-all-inventory-survives-reload',
          JSON.stringify(counts(before)) === JSON.stringify(counts(after)),
          { before: counts(before), after: counts(after) }
        );
        const restored = await pose(qa.page);
        qa.check(
          'reach-shovel-survives-reload',
          restored.inventory.some((item) => item.id === 'shovel' && item.quantity === 1),
          { loadout: restored.loadout, inventory: restored.inventory }
        );
        qa.check(
          'reach-first-person-survives-reload',
          restored.mode === 'first-person',
          restored.mode
        );
        if (qa.touch)
          await qa.activate(qa.page.getByRole('button', { name: 'Empty hands (0)', exact: true }));
        else {
          await qa.page.locator('#canvas').focus();
          await qa.page.keyboard.press('Digit0');
        }
        await qa.page.waitForFunction(
          async () =>
            !(await import('/src/stores/inventoryStore.ts')).useInventoryStore().loadout.hand
        );
        qa.log('reach-reload-equipment-precondition', {
          input: qa.touch ? 'trusted Empty hands (0) tap' : 'trusted Digit0',
          keys: qa.touch ? 0 : 1,
          taps: qa.touch ? 1 : 0,
          previousHand: restored.loadout,
        });
        await seekReach(
          qa,
          restored.yaw,
          Number(options['comfortable-reach']),
          'reloaded-comfortable-scoop'
        );
        await reachAction(qa, 'reloaded-comfortable-scoop', true);
        return;
      }
      const restored = await record(qa, 'first-person-after-reload');
      qa.check(
        'first-person-preference-survives-reload',
        restored.mode === 'first-person',
        restored
      );
      await verticalView(qa, restored.yaw, VERTICAL, 'first-person-body-after-reload');
      await look(qa, restored.yaw, 0.15);
      await walking(qa, 'first-person-reloaded');
      await toggle(qa);
      await record(qa, 'third-person-reloaded');
    },
  };
}

async function navigationEvidence(qa) {
  if (!qa.touch) return;
  const original = qa.page.viewportSize();
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 844, height: 390 },
  ]) {
    await qa.page.setViewportSize(viewport);
    await qa.page.waitForTimeout(350);
    await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
    await qa.page.waitForTimeout(200);
    const label = 'touch-navigation-' + viewport.width + 'x' + viewport.height;
    const inventory = await qa.page.locator('#touch-navigation').evaluate((nav) => ({
      rect: nav.getBoundingClientRect().toJSON(),
      scrollHeight: nav.scrollHeight,
      viewport: { width: innerWidth, height: innerHeight },
      buttons: [...nav.querySelectorAll('button')].map((el) => {
        const b = el.getBoundingClientRect(),
          e = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
        return {
          text: el.innerText,
          label: el.getAttribute('aria-label'),
          disabled: el.disabled,
          rect: b.toJSON(),
          centerHit: e === el || el.contains(e),
        };
      }),
    }));
    await fs.writeFile(
      path.join(qa.out, label + '-inventory.json'),
      JSON.stringify(inventory, null, 2)
    );
    await qa.checkpoint(label);
    qa.check(
      label + '-targets-reachable',
      inventory.buttons.every(
        (b) =>
          b.rect.width >= 44 &&
          b.rect.height >= 44 &&
          b.centerHit &&
          b.rect.top >= 0 &&
          b.rect.bottom <= viewport.height
      ),
      inventory
    );
    await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
  }
  await qa.page.setViewportSize(original);
  await qa.page.waitForTimeout(300);
}
