import { expect, test, type Page } from '@playwright/test';

// Waypoints are saved in atlas coordinates. The visible scene has a floating
// origin, so make the test destination relative to Terr-A in both frames.
async function markGround(page: Page, forward: number, right: number) {
  return page.evaluate(
    async ({ forward, right }) => {
      const navPath = '/src/stores/navigationStore.ts',
        sharedPath = '/src/models/playerOnline/SharedPlayerState.ts';
      const nav = (await import(navPath)).useNavigationStore();
      const shared = (await import(sharedPath)).default.getInstance();
      const foot = shared.findPlayerMesh(),
        virtual = shared.getVirtualPosition();
      const camera = window.scene.activeCamera;
      if (!camera || !foot || !virtual) throw new Error('Camera or Terr-A missing');
      const look = camera.getForwardRay().direction;
      const scale = Math.hypot(look.x, look.z);
      const dx = (look.x * forward + look.z * right) / scale;
      const dz = (look.z * forward - look.x * right) / scale;
      nav.setWaypoint({ x: virtual.x + dx, z: virtual.z + dz }, 'Survey site');
      return { x: foot.position.x + dx, z: foot.position.z + dz };
    },
    { forward, right }
  );
}

async function inspect(page: Page, target: { x: number; z: number }) {
  return page.evaluate(({ x, z }) => {
    const scene = window.scene;
    const active = (name: string) => {
      const mesh = scene.getMeshByName(name);
      return mesh && mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0 ? mesh : null;
    };
    const arrow = active('waypoint-arrow');
    const pin = active('waypoint-pin');
    const player = scene.meshes.find((m) => m.id.startsWith('playerFoot_'));
    const ground = window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
    const anchor = pin?.getAbsolutePosition();
    return {
      arrow: !!arrow,
      pin: !!pin,
      overHead:
        !!arrow &&
        !!player &&
        arrow.getAbsolutePosition().y > player.position.y + player.ellipsoid.y,
      overTarget:
        !!anchor &&
        ground !== undefined &&
        anchor.y > ground &&
        Math.hypot(anchor.x - x, anchor.z - z) < 0.35,
      interactive: !!(arrow?.isPickable || pin?.isPickable),
    };
  }, target);
}

test('3D waypoint follows a near and distant destination, hides and clears without blocking play', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  const hud = page.getByTestId('guidance-waypoint');
  const toggle = page.getByTestId('toggle-waypoints');
  const visible = { arrow: true, pin: true, overHead: true, overTarget: true, interactive: false };
  const far = await markGround(page, 10, 2.5);
  await expect(hud).toContainText('Survey site');
  await expect.poll(() => inspect(page, far)).toEqual(visible);
  await page.screenshot({ path: info.outputPath('waypoint-far.png') });

  await toggle.click();
  await expect(hud).toBeHidden();
  await expect.poll(() => inspect(page, far)).toMatchObject({ pin: false, arrow: false });
  await toggle.click();
  await expect.poll(() => inspect(page, far)).toEqual(visible);

  const near = await markGround(page, 5, -2);
  await expect.poll(() => inspect(page, near)).toEqual(visible);
  // Regression: a compass pointed into the sky for this low, forward-left pin.
  const aim = await page.evaluate(() => {
    const scene = window.scene;
    const arrow = scene.getMeshByName('waypoint-arrow');
    const pin = scene.getMeshByName('waypoint-pin');
    const camera = scene.activeCamera;
    if (!arrow || !pin || !camera) throw new Error('Missing waypoint');
    const screen = (p: typeof camera.globalPosition) => {
      const v = p.clone();
      p.applyRotationQuaternionToRef(camera.absoluteRotation.conjugate(), v);
      return [v.x / v.z, v.y / v.z];
    };
    const origin = camera.globalPosition;
    const center = screen(arrow.position.subtract(origin));
    const end = screen(pin.position.subtract(origin));
    const tip = screen(
      arrow.position.add(arrow.getDirection(camera.upVector).scale(0.61)).subtract(origin)
    );
    const angle = ([x, y]: number[]) => Math.atan2(y - center[1], x - center[0]);
    return Math.cos(angle(end) - angle(tip));
  });
  expect(aim).toBeGreaterThan(0.995);
  await page.screenshot({ path: info.outputPath('waypoint-near.png') });
  const behind = await markGround(page, -9, 4);
  await expect.poll(() => inspect(page, behind)).toMatchObject({ arrow: true, overHead: true });
  await expect(hud).toContainText('10 m');
  await page.screenshot({ path: info.outputPath('waypoint-behind.png') });
  await page.getByRole('button', { name: 'Clear waypoint' }).click();
  await expect(hud).toBeHidden();
  await expect.poll(() => inspect(page, behind)).toMatchObject({ pin: false, arrow: false });
  expect(errors).toEqual([]);
});
