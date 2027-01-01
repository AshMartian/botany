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
async function look(qa, yaw, pitch) {
  for (let n = 0; n < 40; n++) {
    const s = await pose(qa.page),
      vertical = Math.abs(pitch) >= VERTICAL - 0.001,
      effective = Math.max(-VERTICAL, Math.min(VERTICAL, pitch)),
      dy = vertical
        ? Math.sign(pitch) * Math.max(0.2, Math.abs(effective - s.pitch))
        : pitch - s.pitch,
      dx = Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw));
    if (Math.abs(dx) < 0.012 && Math.abs(effective - s.pitch) < (vertical ? 0.0005 : 0.025))
      return s;
    const pt = await qa.page.evaluate((t) => {
      for (const fx of [0.5, 0.35, 0.6, 0.25])
        for (const fy of [0.48, 0.4, 0.58]) {
          const x = Math.round(innerWidth * fx),
            y = Math.round(innerHeight * fy),
            e = document.elementFromPoint(x, y);
          if (t ? e?.closest('#controller_look') : e?.id === 'canvas') return { x, y };
        }
      return null;
    }, qa.touch);
    if (!pt) throw Error('No unobstructed look surface');
    const scale = await qa.page.evaluate(() => window.average || 1),
      clip = (v, l) => Math.max(-l, Math.min(l, v));
    await qa.drag(
      pt.x,
      pt.y,
      clip(
        dx / (scale * 0.004),
        Math.min(pt.x - 15, qa.page.viewportSize().width - pt.x - 15, 150)
      ),
      clip(
        dy / (scale * 0.004),
        Math.min(pt.y - 15, qa.page.viewportSize().height - pt.y - 15, 120)
      ),
      !qa.touch
    );
    await qa.page.waitForTimeout(85);
  }
  throw Error('Look gesture failed ' + JSON.stringify({ yaw, pitch, pose: await pose(qa.page) }));
}
async function toggle(qa) {
  const before = await pose(qa.page);
  const counter = await countUiClicks(qa.page, qa.touch);
  if (qa.touch) {
    await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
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
      await during?.();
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
    await during?.();
    await qa.page.waitForTimeout(ms / 2);
  } finally {
    await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await c.detach();
  }
}
async function walking(qa, mode) {
  const before = await pose(qa.page);
  await move(qa, 650, async () => {
    const active = await record(qa, mode + '-active-walk');
    qa.check(mode + '-active-gait-visible', active.speed > 0 && active.speedType !== 'Idle', {
      speed: active.speed,
      speedType: active.speedType,
      camera: active.camera,
      bones: active.bones,
    });
  });
  await qa.page.waitForTimeout(150);
  const after = await record(qa, mode + '-walking'),
    d = Math.hypot(after.foot.x - before.foot.x, after.foot.z - before.foot.z);
  qa.check(mode + '-movement', d > 0.1, { distance: d, before: before.foot, after: after.foot });
  if (!qa.touch) {
    await qa.page.keyboard.down('ShiftLeft');
    try {
      await move(qa, 600, async () => {
        const active = await record(qa, mode + '-active-sprint');
        qa.check(mode + '-sprint-active', active.speedType === 'Sprint', {
          speed: active.speed,
          speedType: active.speedType,
        });
      });
    } finally {
      await qa.page.keyboard.up('ShiftLeft');
    }
  }
  if (qa.touch)
    await move(
      qa,
      600,
      async () => {
        const active = await record(qa, mode + '-active-sprint');
        qa.check(mode + '-sprint-active', active.speedType === 'Sprint', {
          speed: active.speed,
          speedType: active.speedType,
        });
      },
      50
    );
  const j = await pose(qa.page);
  if (qa.touch) await qa.activate(qa.page.getByRole('button', { name: 'Jump', exact: true }));
  else await qa.page.keyboard.press('Space');
  await qa.page.waitForTimeout(140);
  const mid = await record(qa, mode + '-jump');
  qa.check(mode + '-jump', !mid.grounded || Math.abs(mid.foot.y - j.foot.y) > 0.05, {
    before: j.foot,
    after: mid.foot,
    grounded: mid.grounded,
  });
  await qa.page.waitForTimeout(1450);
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
export default function scenario(options = {}) {
  return {
    mode: 'fixture',
    hypothesis:
      'First-person camera stays body mounted through full look, walking, jumping and collection on natural Mars terrain; switching, construction recovery and reload retain playable views.',
    location: { latitude: 16.875, longitude: -106.875 },
    layout: [
      { name: 'compact', blueprint: 'storage_depot_01', x: 10, z: 12, yaw: 0 },
      { name: 'rotated', blueprint: 'storage_depot_01', x: 18, z: 12, yaw: 90 },
      { name: 'separated', blueprint: 'storage_depot_01', x: -24, z: 14, yaw: 180 },
    ],
    timeout: 420000,
    async run(qa) {
      qa.note(
        'Prepared camera trial: seeded natural-terrain location and three visual-anchor depots, no resource grants, terrain assistance, teleports or clock overrides. No funded progression claim. Desktop V/right-drag/W/Shift/Space. Touch menu taps, CDP finger drags, joystick and Jump.'
      );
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
    async afterReload(qa) {
      if (options.variant === 'navigation') {
        await navigationEvidence(qa);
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
