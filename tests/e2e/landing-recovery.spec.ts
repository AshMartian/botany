import { expect, test } from '@playwright/test';

test('Terr-A takes off, braces and rolls only after a hard impact', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(() => {
    const w = window as any;
    const s = w.scene;
    s.getEngine().getRenderingCanvas().focus();
    const foot = s.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    const bones = s.getMeshByName('Terr-A chassis').skeleton.bones;
    const joint = (name: string) =>
      bones.find((b: any) => b.name.endsWith(':' + name)).getTransformNode();
    const head = joint('Head');
    const hips = joint('Hips');
    const origin = foot.position.clone();
    let lastY = foot.position.y;
    w.landingAudit = {
      stable: 0,
      max: 0,
      turned: false,
      clips: [] as string[],
      idle: false,
      travel: 0,
    };
    s.onAfterRenderObservable.add(() => {
      const a = w.landingAudit;
      a.stable = Math.abs(lastY - foot.position.y) < 0.0001 ? a.stable + 1 : 0;
      lastY = foot.position.y;
      if (a.stable === 10 && a.max < 1) origin.copyFrom(foot.position);
      a.max = Math.max(a.max, foot.position.y - origin.y);
      a.travel = Math.hypot(foot.position.x - origin.x, foot.position.z - origin.z);
      if (head.getAbsolutePosition().y < hips.getAbsolutePosition().y - 0.1) a.turned = true;
      a.idle = false;
      for (const group of s.animationGroups) {
        if (!group.isPlaying || group.weight <= 0) continue;
        const name = group.name.split('_')[0];
        if (!a.clips.includes(name)) a.clips.push(name);
        if (name === 'Idle' && group.weight === 1) a.idle = true;
      }
    });
  });
  // Spawning also places the collider in free fall. Wait for stable
  // contact before pressing Space, the same gate used by the game.
  await page.waitForFunction(() => (window as any).landingAudit.stable >= 10);
  await page.keyboard.press('Space');
  await expect
    .poll(() => page.evaluate(() => (window as any).landingAudit), { timeout: 8000 })
    .toMatchObject({ idle: true, clips: expect.arrayContaining(['JumpFinish']) });
  const jump = await page.evaluate(() => (window as any).landingAudit);
  expect(jump.clips).toEqual(expect.arrayContaining(['JumpStart', 'JumpMiddle', 'JumpFinish']));
  expect(jump.turned).toBe(false);
  expect(jump.travel).toBeLessThan(0.1);
  expect(jump.max).toBeGreaterThan(5);
  await page.evaluate(() => {
    const s = (window as any).scene;
    s.meshes.find((m: any) => m.name.startsWith('playerFoot_')).position.y += 12;
  });
  await expect
    .poll(() => page.evaluate(() => (window as any).landingAudit), { timeout: 8000 })
    .toMatchObject({ turned: true, idle: true });
  const drop = await page.evaluate(() => (window as any).landingAudit);
  expect(drop.travel).toBeGreaterThan(1.3);
  expect(drop.travel).toBeLessThan(2.6);
  expect(errors).toEqual([]);
});
