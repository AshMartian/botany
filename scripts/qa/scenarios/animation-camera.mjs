import fs from 'node:fs/promises';
import path from 'node:path';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
const { countUiClicks } = await uiAuditHelper();
const VERTICAL = Math.PI / 2;

// Gameplay reads the final render pose. Initial loose ore is declared setup;
// after that boundary every game change uses trusted native controls.
async function pose(page) {
  return page.evaluate(async () => {
    if (window.__qaAnimationCameraRead) return window.__qaAnimationCameraRead();
    const [
      { usePlayerStore },
      { useInventoryStore },
      { usePlayerCameraStore },
      { getPlayerHeadPose },
      { animationCameraSnapshot },
      { animationSnapshot },
      { actionMotionSnapshot },
      { default: crosshair },
      { default: World },
    ] = await Promise.all([
      import('/src/stores/playerStore.ts'),
      import('/src/stores/inventoryStore.ts'),
      import('/src/stores/playerCameraStore.ts'),
      import('/src/models/common/character/HeadPose.ts'),
      import('/src/models/playerSelf/AnimationCamera.ts'),
      import('/src/models/common/character/Animation.ts'),
      import('/src/models/common/character/ToolMotion.ts'),
      import('/src/services/CrosshairService.ts'),
      import('/src/models/terrain/WorldManager.ts'),
    ]);
    window.__qaAnimationCameraRead = () => {
      const players = usePlayerStore(),
        inventory = useInventoryStore(),
        id = players.selfPlayerId;
      const scene = window.scene,
        camera = window.camera.babylonCamera;
      const head = scene.getMeshById('playerHead_' + id),
        foot = scene.getMeshById('playerFoot_' + id);
      const p = getPlayerHeadPose(scene, id),
        q = p?.cameraRotation;
      const eyeNode = p && scene.getTransformNodeById(p.eyeNodeId);
      eyeNode?.computeWorldMatrix(true);
      const vector = (v) => v && { x: v.x, y: v.y, z: v.z };
      const V = camera.position.constructor,
        M = camera.getWorldMatrix().constructor,
        Q = q?.constructor;
      const actualQuaternion =
        camera.rotationQuaternion ??
        Q?.RotationYawPitchRoll(camera.rotation.y, camera.rotation.x, camera.rotation.z);
      const expectedMatrix = q && M.Compose(V.One(), q, V.Zero());
      const director = animationCameraSnapshot(scene, id, true);
      const firstPerson = usePlayerCameraStore().mode === 'first-person';
      const expectedShotQuaternion =
        director.pose &&
        (firstPerson && q
          ? Q.Slerp(q, Q.FromArray(director.pose.rotation), director.pose.weight)
              .normalize()
              .asArray()
          : director.pose.weight >= 0.999999
            ? Q.FromArray(director.pose.rotation).normalize().asArray()
            : undefined);
      const matrixError = (a, b) => Math.max(...Array.from(a.m, (v, i) => Math.abs(v - b.m[i])));
      const activeCamera = scene.activeCamera;
      const hit = crosshair.currentHit,
        point = hit?.pickedPoint,
        mesh = hit?.pickedMesh;
      const ancestors = [];
      for (let node = mesh; node; node = node.parent) ancestors.push(node.id);
      return {
        time: performance.now(),
        frame: scene.getFrameId(),
        mode: usePlayerCameraStore().mode,
        yaw: head.rotation.y,
        pitch: head.rotation.x,
        foot: vector(foot.position),
        footContactAnchor: {
          x: foot.position.x,
          // Read the physical boot clearance used by ToolMotion.contactAnchor.
          y: foot.position.y - foot.getBoundingInfo().boundingBox.extendSizeWorld.y - 0.06,
          z: foot.position.z,
        },
        eyeProxy: vector(head.position),
        camera: vector(camera.position),
        cameraRotation: vector(camera.rotation),
        cameraQuaternion: actualQuaternion?.asArray(),
        cameraForward: vector(camera.getForwardRay().direction),
        cameraUp: vector(V.TransformNormal(V.Up(), camera.getWorldMatrix()).normalize()),
        expectedForward:
          expectedMatrix && vector(V.TransformNormal(V.Forward(), expectedMatrix).normalize()),
        expectedUp: expectedMatrix && vector(V.TransformNormal(V.Up(), expectedMatrix).normalize()),
        playerCameraActive: scene.activeCamera === camera,
        transformError: matrixError(
          scene.getTransformMatrix(),
          activeCamera.getViewMatrix().multiply(activeCamera.getProjectionMatrix())
        ),
        viewError: matrixError(scene.getViewMatrix(), activeCamera.getViewMatrix()),
        projectionError: matrixError(
          scene.getProjectionMatrix(),
          activeCamera.getProjectionMatrix()
        ),
        actualEye: eyeNode && vector(eyeNode.getAbsolutePosition()),
        eyeNodeId: eyeNode?.id,
        headPose: p && {
          valid: p.valid,
          frame: p.frame,
          position: vector(p.position),
          headPosition: vector(p.headPosition),
          headRotation: p.headRotation.asArray(),
          cameraRotation: p.cameraRotation.asArray(),
          bindEye: vector(p.bindEye),
        },
        director,
        expectedShotQuaternion,
        animationCameraInputBlocked: window.camera.isAnimationCameraInputBlocked,
        animation: animationSnapshot(scene, id),
        animationCameraActive: window.camera.isAnimationCameraActive,
        motion: actionMotionSnapshot(scene),
        clips: scene.animationGroups
          .filter((g) => g.isPlaying && g.weight > 0)
          .map((g) => ({ name: g.name, weight: g.weight, frame: g.getCurrentFrame() })),
        grounded: !players.selfPlayer.move.isFlying,
        moving: players.selfPlayer.move.forward.isMoving,
        speed: players.selfPlayer.move.speed,
        speedType: players.selfPlayer.move.speedType,
        jumpRunning: players.selfPlayer.move.jumpRunning,
        actions: players.interactions.map((a) => ({
          key: a.key,
          text: a.text,
          disabled: a.disabled,
          resourceItemId: a.resourceItemId,
          resourceDelta: a.resourceDelta,
          resourceIntent: a.resourceIntent,
        })),
        loadout: inventory.loadout.hand?.id,
        shovelMode: inventory.shovelMode,
        inventory: inventory.items.map(({ id, quantity, position }) => ({
          id,
          quantity,
          position,
        })),
        target: {
          point: vector(point),
          globalPoint: point && World.toGlobal(point).asArray(),
          mesh: mesh?.name,
          dropId: mesh?.metadata?.dropId,
          terrain: !!(mesh?.metadata?.isTerrainChunk || mesh?.metadata?.volumetricTerrain),
          horizontalMetres:
            point && Math.hypot(point.x - foot.position.x, point.z - foot.position.z),
          ownBody: ancestors.some((n) =>
            ['characterRoot_', 'playerFoot_', 'playerHead_'].some((prefix) => n === prefix + id)
          ),
        },
      };
    };
    return window.__qaAnimationCameraRead();
  });
}

async function capture(qa, name) {
  const before = await qa.page.evaluate(() => performance.now());
  const observed = await pose(qa.page);
  await qa.page.screenshot({ path: path.join(qa.out, name + '.png') });
  observed.ui = await qa.page.evaluate(() =>
    Array.from(document.querySelectorAll('button,[role=button]'))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          text: el.textContent?.trim().replace(/\s+/g, ' '),
          label: el.getAttribute('aria-label'),
          disabled: !!el.disabled,
          bounds: { x: r.x, y: r.y, width: r.width, height: r.height },
          centerHit:
            r.width > 0 &&
            r.height > 0 &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
        };
      })
      .filter((el) => el.bounds.width > 0 && el.bounds.height > 0)
  );
  observed.captureInterval = [before, await qa.page.evaluate(() => performance.now())];
  await fs.writeFile(path.join(qa.out, name + '-pose.json'), JSON.stringify(observed, null, 2));
  qa.log('animation-camera-frame', { name, observed });
  return observed;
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

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.x * b.x + a.y * b.y + a.z * b.z)));
const quaternionAngle = (a, b) =>
  2 * Math.acos(Math.max(0, Math.min(1, Math.abs(a.reduce((sum, v, i) => sum + v * b[i], 0)))));
const quantity = (s, id) =>
  s.inventory.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
async function trace(qa, name, run, { action, headMoves = false } = {}) {
  await pose(qa.page);
  await qa.page.evaluate(() => {
    if (window.__qaAnimationCameraTrace) throw Error('Trace already active');
    const frames = [],
      errors = [];
    const token = window.scene.onAfterRenderObservable.add(() => {
      if (frames.length >= 4000) return;
      try {
        frames.push(window.__qaAnimationCameraRead());
      } catch (e) {
        if (errors.length < 10) errors.push(String(e));
      }
    });
    window.__qaAnimationCameraTrace = { frames, errors, token };
  });
  let failure;
  try {
    await run();
  } catch (e) {
    failure = e;
  }
  const result = await qa.page.evaluate(() => {
    const t = window.__qaAnimationCameraTrace;
    window.scene.onAfterRenderObservable.remove(t.token);
    delete window.__qaAnimationCameraTrace;
    return { frames: t.frames, errors: t.errors };
  });
  await fs.writeFile(path.join(qa.out, name + '-rendered.json'), JSON.stringify(result, null, 2));
  if (failure) throw failure;
  qa.check(name + '-rendered-frames', result.frames.length >= 5 && !result.errors.length, {
    frames: result.frames.length,
    errors: result.errors,
  });
  const rendered = result.frames.filter((s) => s.playerCameraActive);
  qa.check(
    name + '-all-rendered-eye-frames-current',
    rendered.every(
      (s) =>
        s.headPose?.valid &&
        s.headPose.frame === s.frame &&
        s.actualEye &&
        distance(s.actualEye, s.headPose.position) < 0.004
    ),
    { frames: rendered.length }
  );
  qa.check(
    name + '-all-scene-matrices',
    rendered.every(
      (s) => s.viewError < 1e-5 && s.projectionError < 1e-5 && s.transformError < 1e-5
    ),
    {
      maxTransform: Math.max(0, ...rendered.map((s) => s.transformError)),
      maxView: Math.max(0, ...rendered.map((s) => s.viewError)),
      maxProjection: Math.max(0, ...rendered.map((s) => s.projectionError)),
    }
  );
  const shots = rendered.filter((s) => s.director?.pose && s.director.pose.weight > 0);
  qa.check(
    name + '-shot-render-policy',
    rendered.every((s) => s.animationCameraInputBlocked === s.director.blocksActions) &&
      shots.every(
        (s) =>
          s.cameraQuaternion.every(Number.isFinite) &&
          Math.abs(Math.hypot(...s.cameraQuaternion) - 1) < 1e-5 &&
          (s.expectedShotQuaternion
            ? quaternionAngle(s.cameraQuaternion, s.expectedShotQuaternion) < 0.003
            : s.mode === 'third-person' && s.director.pose.weight < 0.999999)
      ),
    {
      shotFrames: shots.length,
      maxRotationRad: Math.max(
        0,
        ...shots
          .filter((s) => s.expectedShotQuaternion)
          .map((s) =>
            s.expectedShotQuaternion
              ? quaternionAngle(s.cameraQuaternion, s.expectedShotQuaternion)
              : Infinity
          )
      ),
      partialTPSmoothingNotReconstructed: shots.filter(
        (s) => s.mode === 'third-person' && !s.expectedShotQuaternion
      ).length,
      policyMismatches: rendered.filter(
        (s) => s.animationCameraInputBlocked !== s.director.blocksActions
      ).length,
    }
  );
  const fp = result.frames.filter(
    (s) =>
      s.mode === 'first-person' &&
      s.playerCameraActive &&
      !s.animationCameraActive &&
      !s.director?.active &&
      !(s.director?.weight > 0)
  );
  if (action && rendered.some((s) => s.mode === 'first-person'))
    qa.check(name + '-returned-head-follow-frames', fp.length >= 5, {
      offOverrideFrames: fp.length,
      shotFrames: shots.length,
    });
  if (fp.length) {
    qa.check(
      name + '-scene-camera-matrices',
      fp.every((s) => s.viewError < 1e-5 && s.projectionError < 1e-5 && s.transformError < 1e-5),
      {
        maxView: Math.max(...fp.map((s) => s.viewError)),
        maxProjection: Math.max(...fp.map((s) => s.projectionError)),
      }
    );
    const deltas = fp.map((s) => ({
      valid: !!s.headPose?.valid,
      frame: s.frame,
      poseFrame: s.headPose?.frame,
      eye: s.headPose?.valid ? distance(s.camera, s.headPose.position) : Infinity,
      entity: s.actualEye ? distance(s.camera, s.actualEye) : Infinity,
      forward: s.expectedForward ? angle(s.cameraForward, s.expectedForward) : Infinity,
      up: s.expectedUp ? angle(s.cameraUp, s.expectedUp) : Infinity,
    }));
    qa.check(
      name + '-final-head-follow',
      fp.length >= 5 &&
        deltas.every(
          (d) =>
            d.valid &&
            d.frame === d.poseFrame &&
            d.eye < 0.004 &&
            d.entity < 0.004 &&
            d.forward < 0.003 &&
            d.up < 0.003
        ),
      {
        frames: fp.length,
        maxEyeM: Math.max(...deltas.map((d) => d.eye)),
        maxEntityEyeM: Math.max(...deltas.map((d) => d.entity)),
        maxForwardRad: Math.max(...deltas.map((d) => d.forward)),
        maxUpRad: Math.max(...deltas.map((d) => d.up)),
        stale: deltas.filter((d) => !d.valid || d.frame !== d.poseFrame).slice(0, 10),
      }
    );
  }
  if (action) {
    const active = result.frames.filter((s) => s.motion?.action === action);
    qa.check(
      name + '-actual-contact',
      active.some((s) => s.motion.contactDue || s.motion.phase === 'recover'),
      {
        action,
        frames: active.length,
        contactFrames: active.filter((s) => s.motion.contactDue).length,
      }
    );
    if (['Collect', 'Scoop'].includes(action) && active.some((s) => s.mode === 'first-person')) {
      const work = active.filter((s) => s.director.owner === 'hand-work' && s.director.active);
      qa.check(
        name + '-nonblocking-work-camera',
        work.length >= 3 && work.every((s) => !s.animationCameraInputBlocked),
        {
          workFrames: work.length,
          blockedFrames: work.filter((s) => s.animationCameraInputBlocked).length,
        }
      );
    }
    if (headMoves) {
      const offsets = active
        .filter((s) => s.headPose?.valid)
        .map((s) => ({
          x: s.headPose.position.x - s.eyeProxy.x,
          y: s.headPose.position.y - s.eyeProxy.y,
          z: s.headPose.position.z - s.eyeProxy.z,
        }));
      const span = offsets.length ? Math.max(...offsets.map((v) => distance(v, offsets[0]))) : 0;
      qa.check(name + '-animated-eye-not-collision-proxy', span > 0.02, { spanM: span });
    }
  }
  qa.log('animation-trace-summary', { name, frames: result.frames.length, fpFrames: fp.length });
  return result.frames;
}
async function setTool(qa, id = null) {
  const item = await qa.page.evaluate(
    async (id) =>
      (await import('/src/stores/inventoryStore.ts'))
        .useInventoryStore()
        .items.find((i) => i.id === id)?.position,
    id
  );
  const counter = await countUiClicks(qa.page, qa.touch);
  if (!id || item?.type === 'hotbar') {
    const index = id ? item.index : -1;
    if (qa.touch) {
      const field = qa.page.locator('.hotbar-container:not(.inventory-mode)');
      const slot =
        index < 0
          ? field.getByRole('button', { name: 'Empty hands (0)', exact: true })
          : field.locator('.hotbar-slot[data-inventory-index="' + index + '"]');
      const box = await slot.boundingBox();
      const safe =
        box &&
        (await qa.page.evaluate(
          ({ x, y }) => !document.elementFromPoint(x, y)?.closest('.remove-item-btn'),
          { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        ));
      qa.check('field-equipment-centre', safe && box.width >= 44 && box.height >= 44, {
        box,
        safe,
      });
      await qa.activate(slot);
    } else await qa.page.keyboard.press(index < 0 ? 'Digit0' : 'Digit' + (index + 1));
  } else {
    if (qa.touch) {
      await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
      await qa.activate(
        qa.page.locator('#touch-navigation').getByRole('button', { name: 'Inventory', exact: true })
      );
    } else await qa.page.keyboard.press('KeyI');
    const panel = qa.page.locator('.inventory-panel');
    await panel.waitFor();
    await qa.activate(
      panel
        .locator('.inventory-slot')
        .filter({ has: qa.page.locator('[data-item-id="' + id + '"]') })
        .first()
    );
    await qa.activate(panel.getByRole('button', { name: 'Wield', exact: true }));
    await qa.activate(panel.getByRole('button', { name: 'Close inventory', exact: true }));
    await panel.waitFor({ state: 'hidden' });
    await qa.page.locator('#canvas').focus();
  }
  await qa.page.waitForFunction(
    async (id) =>
      ((await import('/src/stores/inventoryStore.ts')).useInventoryStore().loadout.hand?.id ??
        null) === id,
    id
  );
  const clicks = await counter.count();
  await counter.stop();
  qa.log('equipment-inputs', { id, pointer: clicks, keys: qa.touch ? 0 : 1 });
}
async function seekGround(qa, yaw, requested, name) {
  let lo = 0.2,
    hi = VERTICAL,
    s;
  for (let n = 0; n < 12; n++) {
    const mid = (lo + hi) / 2;
    await look(qa, yaw, mid);
    await qa.page.waitForTimeout(170);
    s = await pose(qa.page);
    if (s.target.terrain && Math.abs(s.target.horizontalMetres - requested) < 0.045) break;
    if (
      !s.target.terrain ||
      !Number.isFinite(s.target.horizontalMetres) ||
      s.target.horizontalMetres > requested
    )
      lo = mid;
    else hi = mid;
  }
  qa.check(
    name + '-ground-distance',
    s.target.terrain && !s.target.ownBody && Math.abs(s.target.horizontalMetres - requested) < 0.09,
    { requested, observed: s.target }
  );
  return s;
}
async function stableRecoveryOffer(qa, name) {
  const samples = [];
  let state;
  // The shipped Idle loop is 8.333s at its normal rate. Include screenshot delay.
  for (let i = 0; i <= 90; i++) {
    if (i) await qa.page.waitForTimeout(100);
    state = await pose(qa.page);
    const offered = state.actions.find((a) => a.key === 'F'),
      dropM = state.footContactAnchor.y - state.target.point?.y,
      verticalMarginM = 0.2 - dropM;
    const enabled =
      state.grounded &&
      !state.moving &&
      !state.motion &&
      state.animation?.clip === 'Idle' &&
      state.target.terrain &&
      !state.target.ownBody &&
      offered?.resourceIntent === 'Collect' &&
      !offered.disabled &&
      Number.isFinite(verticalMarginM) &&
      verticalMarginM >= 0.08;
    samples.push({
      time: state.time,
      frame: state.frame,
      anchor: state.footContactAnchor,
      idle: state.clips.find((c) => c.name.startsWith('Idle_')),
      headPosition: state.headPose?.headPosition,
      target: state.target,
      offered,
      verticalMarginM,
      enabled,
    });
    if (!enabled) break;
  }
  const elapsedMs = samples.at(-1).time - samples[0].time,
    stable = elapsedMs >= 9000 && samples.length === 91 && samples.every((s) => s.enabled);
  await fs.writeFile(
    path.join(qa.out, name + '-stability.json'),
    JSON.stringify({ stable, elapsedMs, samples }, null, 2)
  );
  qa.log('reach-recovery-stability', { name, stable, elapsedMs, samples });
  return { stable, state };
}
async function recoverHandReach(qa, yaw) {
  let s = await seekGround(qa, yaw, 0.65, 'recover-hand-reach');
  // After one legitimate move, retarget adjacent ground rather than the bowl edge.
  for (let attempt = 0; attempt < 1; attempt++) {
    const offered = s.actions.find((a) => a.key === 'F');
    if (offered && !offered.disabled) {
      const candidate = await stableRecoveryOffer(qa, 'recover-original-ground');
      s = candidate.state;
      if (candidate.stable) return s;
      break;
    }
    qa.check('recovery-obeys-reach-feedback', /Move closer/.test(offered?.text ?? ''), {
      action: offered,
      target: s.target,
    });
    const before = s,
      terrain = await terrainPatch(qa, before.target.globalPoint);
    const stock = (p) =>
      Object.fromEntries(
        [...new Set(p.inventory.map((i) => i.id))].sort().map((id) => [id, quantity(p, id)])
      );
    await capture(qa, 'reach-recovery-' + attempt + '-before-move');
    await move(qa, 180);
    await qa.page.waitForFunction(
      () => {
        const p = window.__qaAnimationCameraRead();
        return p.grounded && !p.moving && !p.motion;
      },
      null,
      { timeout: 3000 }
    );
    await qa.page.waitForTimeout(250);
    s = await seekGround(qa, yaw, 0.65, 'recover-after-move-' + attempt);
    const unchanged = await terrainPatch(qa, before.target.globalPoint);
    const travelled = Math.hypot(s.foot.x - before.foot.x, s.foot.z - before.foot.z);
    qa.check('recovery-moves-through-controls', travelled > 0.03, {
      attempt,
      travelledM: travelled,
      before: before.foot,
      after: s.foot,
    });
    qa.check(
      'recovery-movement-preserves-stock',
      JSON.stringify(stock(before)) === JSON.stringify(stock(s)),
      { before: stock(before), after: stock(s) }
    );
    qa.check(
      'recovery-movement-does-not-excavate',
      terrain.every(
        (v, i) => v !== null && unchanged[i] !== null && Math.abs(v - unchanged[i]) < 1e-5
      ),
      { before: terrain, after: unchanged }
    );
    qa.log('reach-recovery-inputs', {
      attempt,
      device: qa.touch ? 'touch' : 'desktop',
      keyHolds: qa.touch ? 0 : 1,
      joystickGestures: qa.touch ? 1 : 0,
      holdMs: 180,
      travelledM: travelled,
      footBefore: before.foot,
      footAfter: s.foot,
      targetBefore: before.target,
      targetAfter: s.target,
      action: s.actions.find((a) => a.key === 'F'),
    });
    await capture(qa, 'reach-recovery-' + attempt + '-after-move');
  }
  for (const turn of [Math.PI / 2, -Math.PI / 2]) {
    s = await seekGround(qa, yaw + turn, 0.65, 'recover-adjacent-ground-' + Math.sign(turn));
    qa.log('reach-recovery-retarget', {
      turnRad: turn,
      target: s.target,
      action: s.actions.find((a) => a.key === 'F'),
    });
    await capture(qa, 'reach-recovery-adjacent-' + Math.sign(turn));
    const candidate = await stableRecoveryOffer(qa, 'recover-adjacent-' + Math.sign(turn));
    s = candidate.state;
    if (candidate.stable) return s;
  }
  qa.check('recovery-offered-after-bounded-controls', false, {
    target: s.target,
    actions: s.actions,
  });
  return s;
}
async function terrainHeight(qa, point) {
  return qa.page.evaluate(async (point) => {
    const World = (await import('/src/models/terrain/WorldManager.ts')).default;
    const { pickWorldRay } = await import('/src/models/terrain/TerrainRayPicker.ts');
    const c = window.scene.activeCamera,
      V = c.position.constructor,
      R = c.getForwardRay().constructor,
      p = World.toEngine(V.FromArray(point));
    return (
      pickWorldRay(
        window.scene,
        new R(p.add(new V(0, 8, 0)), new V(0, -1, 0), 16),
        (m) =>
          !!(m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain) &&
          m.isEnabled() &&
          m.isVisible
      )?.pickedPoint?.y ?? null
    );
  }, point);
}
async function terrainPatch(qa, point) {
  const values = [];
  for (const dx of [-1, 0, 1])
    for (const dz of [-1, 0, 1])
      values.push(await terrainHeight(qa, [point[0] + dx, point[1], point[2] + dz]));
  return values;
}
async function action(qa, name, kind, { blocked = false, headMoves = false } = {}) {
  await capture(qa, name + '-before');
  const before = await pose(qa.page),
    a = before.actions.find((a) => a.key === 'F');
  qa.check(name + '-offered', !!a && !!a.disabled === blocked && !before.target.ownBody, {
    action: a,
    target: before.target,
    expectedEnabled: !blocked,
  });
  const y = before.target.terrain ? await terrainPatch(qa, before.target.globalPoint) : null;
  const rendered = await trace(
    qa,
    name,
    async () => {
      if (qa.touch) {
        const button = qa.page
          .getByRole('group', { name: 'Target actions', exact: true })
          .getByRole('button')
          .first();
        if (blocked) {
          const box = await button.boundingBox();
          if (!box) throw Error('Blocked action hidden');
          await qa.page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
        } else await qa.activate(button);
      } else await qa.page.keyboard.press('KeyF');
      if (!blocked) {
        await qa.page.waitForFunction(() => !!window.__qaAnimationCameraRead().motion, null, {
          timeout: 1800,
        });
        for (const [i, delay] of [55, 120, 150].entries()) {
          await qa.page.waitForTimeout(delay);
          await capture(qa, name + '-active-' + i);
        }
      }
      await qa.page.waitForTimeout(blocked ? 650 : 1300);
    },
    { action: blocked ? undefined : kind, headMoves }
  );
  if (blocked)
    qa.check(
      name + '-no-accepted-animation',
      rendered.every((s) => !s.motion),
      { motionFrames: rendered.filter((s) => s.motion).length }
    );
  const after = await capture(qa, name + '-after');
  if (before.target.terrain) {
    const nextY = await terrainPatch(qa, before.target.globalPoint);
    qa.check(
      name + '-terrain-result',
      y.every(Number.isFinite) &&
        nextY.every(Number.isFinite) &&
        (blocked
          ? y.every((v, i) => Math.abs(nextY[i] - v) < 0.0001)
          : y.some((v, i) => Math.abs(nextY[i] - v) > 0.0001)),
      { beforeY: y, afterY: nextY, point: before.target.globalPoint }
    );
  }
  const item = a.resourceItemId ?? (kind === 'Scoop' ? 'regolith' : null),
    delta = a.resourceDelta ?? (['Scoop', 'Collect'].includes(kind) ? 1 : 0);
  if (item)
    qa.check(
      name + '-inventory-result',
      (['regolith', 'soil'].includes(item)
        ? quantity(after, 'regolith') +
          quantity(after, 'soil') -
          quantity(before, 'regolith') -
          quantity(before, 'soil')
        : quantity(after, item) - quantity(before, item)) === (blocked ? 0 : delta),
      { item, before: quantity(before, item), after: quantity(after, item), quoted: delta, blocked }
    );
  qa.check(
    name + '-recovered',
    after.grounded &&
      !after.moving &&
      !after.motion &&
      !after.animationCameraActive &&
      !after.director.active &&
      !after.director.pending,
    {
      grounded: after.grounded,
      moving: after.moving,
      motion: after.motion,
      director: after.director,
      animationCameraActive: after.animationCameraActive,
    }
  );
  return after;
}
async function chooseMode(qa, mode) {
  const panel = qa.page.locator('.tool-overlay'),
    title = panel.locator('.tool-title');
  const choice = panel.getByRole('button', { name: mode, exact: true, includeHidden: true });
  if ((await choice.getAttribute('aria-pressed')) === 'true') {
    qa.log('tool-mode-inputs', { mode, sameChoice: true, pointer: 0, keys: 0 });
    return;
  }
  const counter = await countUiClicks(qa.page, qa.touch);
  let keys = 0;
  try {
    if (!qa.touch) {
      await qa.page.locator('#canvas').focus();
      await qa.page.keyboard.press('KeyQ');
      keys++;
      await qa.page.waitForFunction(
        () =>
          !document.pointerLockElement &&
          document.getElementById('canvas').dataset.lookMode !== 'locked',
        null,
        { timeout: 2000 }
      );
      qa.check('tool-mode-native-cursor-unlocked', true, {
        key: 'Q',
        lookMode: await qa.page.locator('#canvas').getAttribute('data-look-mode'),
      });
    }
    if ((await title.getAttribute('aria-expanded')) === 'false') await qa.activate(title);
    await qa.activate(choice);
    await qa.page.waitForFunction(
      (mode) =>
        Array.from(document.querySelectorAll('.tool-overlay button[aria-pressed]')).some(
          (b) => b.textContent.trim() === mode && b.getAttribute('aria-pressed') === 'true'
        ),
      mode
    );
    if (mode !== 'All')
      await qa.page.waitForFunction(
        async (mode) =>
          (await import('/src/stores/inventoryStore.ts')).useInventoryStore().shovelMode === mode,
        mode
      );
    await capture(qa, 'tool-mode-' + mode.toLowerCase() + '-selected');
    if (!qa.touch) {
      const viewport = qa.page.viewportSize(),
        x = viewport.width * 0.5,
        y = viewport.height * 0.45;
      qa.check(
        'tool-mode-normal-return-hits-canvas',
        await qa.page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id === 'canvas', {
          x,
          y,
        }),
        { x, y }
      );
      await qa.page.mouse.click(x, y);
      await qa.page.waitForFunction(
        () =>
          document.pointerLockElement === document.getElementById('canvas') ||
          document.getElementById('canvas').dataset.lookMode === 'drag',
        null,
        { timeout: 2000 }
      );
      qa.check(
        'tool-mode-normal-gameplay-resumed',
        await qa.page.locator('#canvas').evaluate((c) => document.activeElement === c),
        {
          lookMode: await qa.page.locator('#canvas').getAttribute('data-look-mode'),
          nextControl: 'normal look gesture followed by action',
        }
      );
    }
    qa.log('tool-mode-inputs', {
      mode,
      sameChoice: false,
      device: qa.touch ? 'touch' : 'desktop',
      pointer: await counter.count(),
      keys,
      nativeCursorKey: qa.touch ? null : 'Q',
      normalReturn: qa.touch ? 'touch look surface' : 'trusted canvas click',
      browserPointerMutation: false,
    });
  } finally {
    await counter.stop();
  }
}
async function prepareGaitRoute(qa, label, preferredYaw) {
  await qa.view('orbit');
  await qa.checkpoint(label + '-route-oblique');
  await qa.walk();
  const candidates = [];
  let inspection;
  for (const yaw of [
    preferredYaw,
    preferredYaw - Math.PI / 2,
    preferredYaw + Math.PI / 2,
    preferredYaw + Math.PI,
  ]) {
    inspection = await qa.page.evaluate(
      ({ yaw, length, radius }) => {
        const state = window.__qaAnimationCameraRead(),
          start = state.foot,
          direction = { x: Math.sin(yaw), z: Math.cos(yaw) },
          end = { x: start.x + direction.x * length, z: start.z + direction.z * length },
          playerId = state.eyeNodeId.replace(/^playerEye_/, '');
        const own = (mesh) => {
          for (let node = mesh; node; node = node.parent)
            if (
              ['characterRoot_', 'playerFoot_', 'playerHead_'].some(
                (prefix) => node.id === prefix + playerId
              )
            )
              return true;
          return false;
        };
        const intersects = (min, max) => {
          let near = 0,
            far = length;
          for (const axis of ['x', 'z']) {
            const lo = min[axis] - radius,
              hi = max[axis] + radius,
              d = direction[axis];
            if (Math.abs(d) < 0.000001) {
              if (start[axis] < lo || start[axis] > hi) return false;
            } else {
              const a = (lo - start[axis]) / d,
                b = (hi - start[axis]) / d;
              near = Math.max(near, Math.min(a, b));
              far = Math.min(far, Math.max(a, b));
              if (far < near) return false;
            }
          }
          return true;
        };
        const colliders = [];
        for (const mesh of window.scene.meshes) {
          if (
            !mesh.isEnabled() ||
            !(mesh.checkCollisions || mesh.metadata?.pioneerCameraObstacle) ||
            mesh.metadata?.isTerrainChunk ||
            mesh.metadata?.volumetricTerrain ||
            own(mesh)
          )
            continue;
          mesh.computeWorldMatrix(true);
          const box = mesh.getBoundingInfo().boundingBox,
            min = box.minimumWorld,
            max = box.maximumWorld,
            distance = Math.hypot(
              Math.max(min.x - start.x, 0, start.x - max.x),
              Math.max(min.z - start.z, 0, start.z - max.z)
            );
          if (distance > length + 5) continue;
          colliders.push({
            id: mesh.id,
            name: mesh.name,
            physical: mesh.checkCollisions,
            cameraObstacle: !!mesh.metadata?.pioneerCameraObstacle,
            min: { x: min.x, y: min.y, z: min.z },
            max: { x: max.x, y: max.y, z: max.z },
            corridorIntersection: intersects(min, max),
          });
        }
        const support = Array.from({ length: length + 1 }, (_, metres) => {
          const x = start.x + direction.x * metres,
            z = start.z + direction.z * metres;
          return { metres, x, z, y: window.terrainManager.sampleHeightAtEngine(x, z)?.y };
        });
        return { start, end, yaw, length, radius, colliders, support };
      },
      { yaw, length: 20, radius: 0.8 }
    );
    const clear =
      inspection.support.every((s) => Number.isFinite(s.y)) &&
      inspection.colliders.every((c) => !c.corridorIntersection);
    candidates.push({ yaw, clear, inspection });
    if (clear) break;
  }
  const result = {
    ...inspection,
    candidates,
    selectedCandidateIndex: candidates.findIndex((c) => c.clear),
  };
  await fs.writeFile(
    path.join(qa.out, label + '-route-inspection.json'),
    JSON.stringify(result, null, 2)
  );
  qa.log('gait-route-inspection', { label, ...result });
  qa.check(
    label + '-route-supported-and-clear',
    inspection.support.every((s) => Number.isFinite(s.y)) &&
      inspection.colliders.every((c) => !c.corridorIntersection),
    inspection
  );
  await look(qa, inspection.yaw, 0.12);
  const state = await capture(qa, label + '-route-ground');
  qa.check(
    label + '-route-normal-look',
    state.mode === label &&
      state.playerCameraActive &&
      Math.abs(
        Math.atan2(Math.sin(state.yaw - inspection.yaw), Math.cos(state.yaw - inspection.yaw))
      ) < 0.03,
    { mode: state.mode, actualYaw: state.yaw, expectedYaw: inspection.yaw }
  );
}
async function gait(qa, kind) {
  const state = await pose(qa.page),
    name = state.mode + '-' + kind;
  await look(qa, state.yaw, 0.12);
  if (!qa.touch && kind === 'Walk') await qa.page.keyboard.down('KeyC');
  if (!qa.touch && kind === 'Sprint') await qa.page.keyboard.down('ShiftLeft');
  try {
    await trace(qa, name, async () => {
      await move(
        qa,
        550,
        async ({ session, finger }) => {
          await qa.page.waitForFunction(
            async (kind) =>
              (await import('/src/stores/playerStore.ts')).usePlayerStore().selfPlayer.move
                .speedType === kind,
            kind,
            { timeout: 2200 }
          );
          await capture(qa, name + '-active');
          if (kind === 'Sprint') {
            if (session) {
              const box = await qa.page
                .getByRole('button', { name: 'Jump', exact: true })
                .boundingBox();
              await session.send('Input.dispatchTouchEvent', {
                type: 'touchStart',
                touchPoints: [
                  finger,
                  { id: 2, x: box.x + box.width / 2, y: box.y + box.height / 2 },
                ],
              });
            } else await qa.page.keyboard.press('Space');
            await qa.page.waitForTimeout(225);
            const jumping = await capture(qa, name + '-running-jump');
            qa.check(
              name + '-running-jump-active',
              jumping.moving && jumping.jumpRunning && !jumping.grounded,
              jumping
            );
            await qa.page.waitForTimeout(250);
          }
        },
        kind === 'Walk' ? 14 : kind === 'Sprint' ? 50 : 34
      );
      await capture(qa, name + '-braking');
      await qa.page.waitForTimeout(450);
      await qa.page.waitForFunction(() => window.__qaAnimationCameraRead().grounded, null, {
        timeout: 5000,
      });
      await capture(qa, name + '-recovered');
    });
  } finally {
    if (!qa.touch && kind === 'Walk') await qa.page.keyboard.up('KeyC');
    if (!qa.touch && kind === 'Sprint') await qa.page.keyboard.up('ShiftLeft');
  }
  const after = await pose(qa.page);
  qa.check(
    name + '-movement-and-stop',
    Math.hypot(after.foot.x - state.foot.x, after.foot.z - state.foot.z) > 0.1 && !after.moving,
    { before: state.foot, after: after.foot, moving: after.moving }
  );
}
async function jump(qa, name) {
  const frames = await trace(qa, name, async () => {
    if (qa.touch) await qa.activate(qa.page.getByRole('button', { name: 'Jump', exact: true }));
    else await qa.page.keyboard.press('Space');
    for (const [i, delay] of [60, 170, 320, 500, 750].entries()) {
      await qa.page.waitForTimeout(delay);
      await capture(qa, name + '-' + i);
    }
    await qa.page.waitForFunction(() => window.__qaAnimationCameraRead().grounded, null, {
      timeout: 5000,
    });
    await qa.page.waitForTimeout(500);
    await capture(qa, name + '-standing');
  });
  qa.check(
    name + '-airborne-and-landed',
    frames.some((s) => s.jumpRunning) && frames.some((s) => !s.grounded) && frames.at(-1).grounded,
    {
      airborne: frames.filter((s) => !s.grounded).length,
      clips: [...new Set(frames.flatMap((s) => s.clips.map((c) => c.name)))],
    }
  );
}
async function pickup(qa, pile) {
  for (let n = 0; n < 20; n++) {
    const target = await qa.page.evaluate((id) => {
      const m = window.scene.getTransformNodeByName(id) ?? window.scene.getMeshByName(id);
      if (!m) return null;
      const b = m.getHierarchyBoundingVectors();
      return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 };
    }, pile.id);
    if (!target) throw Error('Prepared pickup disappeared before input');
    const s = await pose(qa.page),
      dx = target.x - s.camera.x,
      dz = target.z - s.camera.z;
    const desiredYaw = Math.atan2(dx, dz),
      desiredPitch = -Math.atan2(target.y - s.camera.y, Math.hypot(dx, dz));
    const actualYaw = Math.atan2(s.cameraForward.x, s.cameraForward.z),
      actualPitch = -Math.atan2(
        s.cameraForward.y,
        Math.hypot(s.cameraForward.x, s.cameraForward.z)
      );
    await look(
      qa,
      s.yaw + Math.atan2(Math.sin(desiredYaw - actualYaw), Math.cos(desiredYaw - actualYaw)),
      s.pitch + desiredPitch - actualPitch
    );
    await qa.page.waitForTimeout(180);
    const p = await pose(qa.page);
    if (p.target.dropId === pile.id && !p.actions.find((a) => a.key === 'F')?.disabled) break;
    if (Math.hypot(target.x - s.foot.x, target.z - s.foot.z) > 0.85) await move(qa, 220);
  }
  const before = await pose(qa.page);
  qa.check('pickup-world-target', before.target.dropId === pile.id && !before.target.ownBody, {
    target: before.target,
    pile,
  });
  const after = await action(qa, 'first-person-loose-pickup', 'Collect');
  qa.check('pickup-real-output', quantity(after, 'iron_ore') - quantity(before, 'iron_ore') === 1, {
    before: quantity(before, 'iron_ore'),
    after: quantity(after, 'iron_ore'),
  });
}
async function initialFixture(qa) {
  const pile = await qa.page.evaluate(async () => {
    const Drop = (await import('/src/services/WorldDropService.ts')).default;
    const p = (await import('/src/stores/playerStore.ts')).usePlayerStore(),
      foot = window.scene.getMeshById('playerFoot_' + p.selfPlayerId),
      point = foot.position.clone().addInPlaceFromFloats(2, 0, 0);
    const ground = window.terrainManager.sampleHeightAtEngine(point.x, point.z);
    if (!ground) throw Error('Initial ore support missing');
    point.y = ground.y;
    const root = Drop.spawnOreDrop(window.scene, point, 'iron_ore', 1);
    if (!root) throw Error('Initial ore fixture failed');
    return { id: root.metadata.dropId, position: root.position.asArray(), quantity: 1 };
  });
  qa.log('declared-initial-fixture', { pile, boundary: 'before any trusted input' });
  qa.note(
    'Prepared fixture: natural site, three depots, runner grants Shovel/Pickaxe/12 Regolith; one Iron Ore pile on sampled support before first trusted input. No later grants/spawns, player/store writes, clock overrides or forced animations. Not funded progression. Rare roll is a separate render-only engineering fixture.'
  );
  if (!qa.touch)
    qa.note(
      'Browser-only document.exitPointerLock may release headless capture before trusted right drags. Native Escape unlock is unverified; no player/camera transforms are edited.'
    );
  return pile;
}
async function otherViews(qa) {
  const counter = await countUiClicks(qa.page, qa.touch);
  let keys = 0,
    cursorRelease = 'not needed';
  try {
    if (qa.touch) {
      await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
      await qa.activate(
        qa.page
          .locator('#touch-navigation')
          .getByRole('button', { name: 'Open mission menu', exact: true })
      );
    } else {
      if (await qa.page.evaluate(() => !!document.pointerLockElement)) {
        // Empty hands has no tool-panel Q shortcut. Native inventory opens the cursor.
        await qa.page.locator('#canvas').focus();
        await qa.page.keyboard.press('KeyI');
        keys++;
        const inventory = qa.page.locator('.inventory-panel');
        await inventory.waitFor();
        await qa.activate(inventory.getByRole('button', { name: 'Close inventory', exact: true }));
        await inventory.waitFor({ state: 'hidden' });
        cursorRelease = 'native inventory open/close';
      }
      await qa.page.waitForFunction(
        () =>
          !document.pointerLockElement &&
          document.getElementById('canvas').dataset.lookMode !== 'locked'
      );
      qa.check('mission-menu-cursor-free', true, { cursorRelease });
      await qa.activate(qa.page.getByRole('button', { name: 'Open mission menu', exact: true }));
    }
    await qa.page.locator('.mission-menu').waitFor();
  } finally {
    qa.log('mission-menu-inputs', {
      device: qa.touch ? 'touch' : 'desktop',
      pointer: await counter.count(),
      keys,
      cursorRelease,
      browserPointerMutation: false,
    });
    await counter.stop();
  }
  await trace(qa, 'first-person-menu-idle', async () => {
    await qa.page.waitForTimeout(650);
    await capture(qa, 'menu-world-head');
  });
  await qa.activate(qa.page.getByRole('button', { name: 'Resume mission', exact: true }));
  await qa.page.locator('.mission-menu').waitFor({ state: 'hidden' });
  await qa.world();
  let s = await capture(qa, 'drone-owns-camera');
  qa.check('drone-owns-camera', !s.playerCameraActive, { mode: s.mode, director: s.director });
  await qa.page.keyboard.press('KeyV');
  s = await pose(qa.page);
  qa.check('drone-protects-player-preference', s.mode === 'first-person', s.mode);
  await qa.walk();
  await trace(qa, 'return-from-drone', async () => {
    await qa.page.waitForTimeout(450);
    await capture(qa, 'returned-from-drone');
  });
  if (qa.touch) {
    await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
    await qa.activate(qa.page.getByRole('button', { name: 'Open orbital atlas', exact: true }));
  } else await qa.page.keyboard.press('KeyM');
  await qa.page.locator('.orbital-map[data-transitioning="false"]').waitFor();
  await qa.checkpoint('atlas-owns-view');
  await qa.activate(qa.page.getByRole('button', { name: 'Close atlas', exact: true }));
  await qa.page.locator('.orbital-map').waitFor({ state: 'hidden' });
  await trace(qa, 'return-from-atlas', async () => {
    await qa.page.waitForTimeout(450);
    await capture(qa, 'returned-from-atlas');
  });
  s = await pose(qa.page);
  qa.check(
    'alternate-views-return-cleanly',
    s.mode === 'first-person' && s.playerCameraActive && !s.director.active && !s.director.pending,
    { mode: s.mode, director: s.director }
  );
}
export default function animationCameraScenario() {
  const receipts = [];
  return {
    mode: 'fixture',
    hypothesis:
      'Rendered first person follows the final named eye/head after animation, IK and action layers; collection, digging and camera handoff/reload remain playable. Rare roll/override sampling is a separate render-only engineering claim.',
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [
      { name: 'compact', blueprint: 'storage_depot_01', x: 10, z: 12, yaw: 0 },
      { name: 'rotated', blueprint: 'storage_depot_01', x: 18, z: 12, yaw: 90 },
      { name: 'separated', blueprint: 'storage_depot_01', x: -24, z: 14, yaw: 180 },
    ],
    inventory: { shovel: 1, pickaxe: 1, regolith: 12 },
    timeout: 420000,
    async run(qa) {
      const pile = await initialFixture(qa);
      await qa.view('overview');
      await qa.checkpoint('layout-overview');
      await qa.view('orbit');
      await qa.checkpoint('layout-oblique');
      await qa.walk();
      const entry = await pose(qa.page);
      qa.check('starts-third-person', entry.mode === 'third-person', entry.mode);
      await toggle(qa);
      await trace(qa, 'first-person-idle', async () => {
        await qa.page.waitForTimeout(700);
        await capture(qa, 'first-person-idle');
      });
      const yaw = (await pose(qa.page)).yaw;
      for (const [name, turn, pitch] of [
        ['up', yaw, -VERTICAL],
        ['down', yaw, VERTICAL],
        ['left', yaw - 1.1, 0.12],
        ['right', yaw + 1.1, 0.12],
      ]) {
        await look(qa, turn, pitch);
        await trace(qa, 'first-person-' + name, async () => {
          await qa.page.waitForTimeout(250);
          await capture(qa, 'first-person-' + name);
        });
        const s = await pose(qa.page);
        qa.check('logical-look-' + name, Math.abs(s.pitch - pitch) < 0.03, {
          pitch: s.pitch,
          yaw: s.yaw,
          expectedPitch: pitch,
          head: s.headPose,
        });
      }
      await pickup(qa, pile);
      await look(qa, (await pose(qa.page)).yaw, VERTICAL);
      qa.log('default-down-target', { observed: (await pose(qa.page)).target });
      await action(qa, 'first-person-default-down-scoop', 'Scoop', { headMoves: true });
      await seekGround(qa, (await pose(qa.page)).yaw, 0.94, 'far-inside-hand-reach');
      await action(qa, 'first-person-far-inside-scoop', 'Scoop', { headMoves: true });
      const aim = (await pose(qa.page)).yaw;
      await seekGround(qa, aim, 1.3, 'outside-hand-reach');
      await action(qa, 'first-person-outside-hand-reach', 'Scoop', { blocked: true });
      await recoverHandReach(qa, aim);
      await action(qa, 'first-person-recovered-scoop', 'Scoop', { headMoves: true });
      await setTool(qa, 'shovel');
      for (const mode of ['Dig', 'Raise', 'Flatten', 'Smooth']) {
        await chooseMode(qa, mode);
        await seekGround(qa, aim, 1, 'shovel-' + mode);
        const s = await pose(qa.page);
        receipts.push({ point: s.target.globalPoint });
        const offered = s.actions.find((a) => a.key === 'F');
        if (
          ['Flatten', 'Smooth'].includes(mode) &&
          offered?.disabled &&
          /^(Already level|Try another spot)$/.test(offered.text)
        ) {
          const after = await action(qa, 'first-person-' + mode.toLowerCase() + '-noop', mode, {
            blocked: true,
          });
          const stock = (x) =>
            x.inventory.map((i) => [i.id, i.quantity]).sort(([a], [b]) => a.localeCompare(b));
          qa.check(
            mode + '-legitimate-noop-preserves-stock',
            JSON.stringify(stock(s)) === JSON.stringify(stock(after)),
            { before: stock(s), after: stock(after), reason: offered.text }
          );
          qa.note(
            mode +
              ' native target was a legitimate no-op: no animation, stock or local terrain change; active stroke covered only by standalone real-rig fixture.'
          );
        } else await action(qa, 'first-person-' + mode.toLowerCase(), mode);
      }
      await setTool(qa, 'pickaxe');
      await chooseMode(qa, 'All');
      await seekGround(qa, aim, 1, 'pickaxe');
      await action(qa, 'first-person-pick', 'Pick');
      await setTool(qa);
      await prepareGaitRoute(qa, 'first-person', Math.PI);
      for (const kind of ['Walk', 'Run', 'Sprint']) await gait(qa, kind);
      await jump(qa, 'first-person-jump');
      await toggle(qa);
      await prepareGaitRoute(qa, 'third-person', -Math.PI / 2);
      for (const kind of ['Walk', 'Run', 'Sprint']) await gait(qa, kind);
      await jump(qa, 'third-person-jump');
      for (const pitch of [-VERTICAL, VERTICAL]) {
        await look(qa, (await pose(qa.page)).yaw, pitch);
        await trace(qa, 'third-person-pole-' + pitch, async () => {
          await qa.page.waitForTimeout(250);
          await capture(qa, 'third-person-pole-' + pitch);
        });
        qa.check(
          'third-person-logical-pole',
          Math.abs((await pose(qa.page)).pitch - pitch) < 0.03,
          { pitch }
        );
      }

      await toggle(qa);
      await look(qa, (await pose(qa.page)).yaw, 0.12);
      await otherViews(qa);
      for (const receipt of receipts) receipt.savedY = await terrainHeight(qa, receipt.point);
      await qa.checkpoint('first-person-selected-for-reload');
    },
    async afterReload(qa, before, after) {
      const counts = (s) => {
        const result = {};
        for (const i of s.inventory) result[i.id] = (result[i.id] ?? 0) + i.quantity;
        return Object.entries(result).sort(([a], [b]) => a.localeCompare(b));
      };
      qa.check(
        'all-inventory-persists',
        JSON.stringify(counts(before)) === JSON.stringify(counts(after)),
        { before: counts(before), after: counts(after) }
      );
      const restored = await pose(qa.page);
      qa.check(
        'first-person-persists-with-no-stale-shot',
        restored.mode === 'first-person' &&
          restored.playerCameraActive &&
          restored.headPose?.valid &&
          !restored.director.active &&
          !restored.director.pending,
        restored
      );
      const terrain = [];
      for (const r of receipts) terrain.push({ ...r, reloadedY: await terrainHeight(qa, r.point) });
      qa.check(
        'modified-terrain-persists',
        terrain.length > 0 &&
          terrain.every(
            (r) => Number.isFinite(r.reloadedY) && Math.abs(r.savedY - r.reloadedY) < 0.02
          ),
        terrain
      );
      await setTool(qa);
      await trace(qa, 'reloaded-idle', async () => {
        await qa.page.waitForTimeout(500);
        await capture(qa, 'reloaded-head-eye');
      });
      await recoverHandReach(qa, (await pose(qa.page)).yaw);
      await action(qa, 'reloaded-scoop', 'Scoop', { headMoves: true });
      await qa.checkpoint('reload-and-repeat-verified');
    },
  };
}
