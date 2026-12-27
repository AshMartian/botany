import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const RENDERS_DIR = path.resolve(process.cwd(), 'test-results/renders');

test.describe('Player IK Visual & Anatomy Audit', () => {
  test.beforeAll(() => {
    fs.mkdirSync(RENDERS_DIR, { recursive: true });
  });

  test('maintains anatomical knee/ankle constraints on flat ground and steep slopes', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.locator('.play .button').first().click();

    await page.waitForFunction(
      () => {
        const dbg = (window as any).__GAME_DEBUG__;
        if (!dbg) return false;
        const s = dbg.getState();
        return s.isWorldLoading === false && s.isPlayerSpawned === true && s.loadedChunkCount >= 1;
      },
      null,
      { timeout: 30_000 }
    );

    await page.evaluate(() => {
      // The gameplay camera updates on every render. Follow the actual
      // animated robot from the side for the entire audit.
      const scene = (window as any).scene;
      const root = scene.meshes.find((m: any) => m.name.startsWith('characterRoot_'));
      scene.onBeforeRenderObservable.add(() => {
        const camera = scene.activeCamera;
        const target = root.position.clone();
        target.y += 0.81;
        camera.position.copyFrom(target);
        camera.position.x += 2.8;
        camera.position.y += 0.18;
        camera.setTarget(target);
        camera.fov = 0.88;
      });
    });
    await page.waitForTimeout(800);

    const flatAudit = await page.evaluate(() => (window as any).__GAME_DEBUG__.getIKAnatomyAudit());
    console.log('[IK FLAT AUDIT]', JSON.stringify(flatAudit));
    await page.screenshot({ path: path.join(RENDERS_DIR, 'ik-01-flat.png') });
    expect(flatAudit).not.toBeNull();
    expect(flatAudit.anatomyValid).toBe(true);

    expect(flatAudit.left.kneeAngleDeg).toBeGreaterThan(150);
    expect(flatAudit.right.kneeAngleDeg).toBeGreaterThan(150);
    await page.locator('#canvas').click({ position: { x: 640, y: 360 } });
    await page.keyboard.down('KeyC');
    await page.keyboard.down('KeyW');
    await page.waitForFunction(() =>
      (window as any).scene.animationGroups.some(
        (g: any) => g.name.startsWith('Walk_') && g.isPlaying && g.weight === 1
      )
    );
    const stride = await page.evaluate(async () => {
      const s = (window as any).scene;
      const skeleton = s.getMeshByName('Terr-A chassis').skeleton;
      const joint = (name: string) =>
        skeleton.bones.find((b: any) => b.name.endsWith(':' + name)).getTransformNode();
      const foot = joint('LeftFoot'),
        hand = joint('LeftHand'),
        hip = joint('Hips');
      const samples: number[][] = [];
      const start = performance.now();
      while (performance.now() - start < 1400) {
        await new Promise(requestAnimationFrame);
        const z = hip.getAbsolutePosition().z;
        samples.push([foot.getAbsolutePosition().z - z, hand.getAbsolutePosition().z - z]);
      }
      samples.sort((a, b) => a[0] - b[0]);
      return [samples[0], samples[samples.length - 1]];
    });
    expect(stride[1][0] - stride[0][0]).toBeGreaterThan(0.5);
    expect(stride[0][1] - stride[1][1]).toBeGreaterThan(0.25);
    await page.screenshot({ path: path.join(RENDERS_DIR, 'ik-walk.png') });
    await page.keyboard.up('KeyW');
    await page.keyboard.up('KeyC');
    await page.waitForTimeout(400);

    // Sculpt a pronounced slope right beside the player so one foot sits higher than the other
    await page.evaluate(() => {
      (window as any).__GAME_DEBUG__.sculptSlopeAtPlayer(1.8, 0, 5, 2.2);
      (window as any).__GAME_DEBUG__.setIKDebug(true);
    });
    await page.waitForTimeout(1000);

    const slopeAudit = await page.evaluate(() =>
      (window as any).__GAME_DEBUG__.getIKAnatomyAudit()
    );
    console.log('[IK SLOPE AUDIT]', JSON.stringify(slopeAudit));
    await page.screenshot({ path: path.join(RENDERS_DIR, 'ik-02-slope.png') });
    expect(slopeAudit).not.toBeNull();
    expect(slopeAudit.anatomyValid).toBe(true);
    expect(Math.max(slopeAudit.left.kneeAngleDeg, slopeAudit.right.kneeAngleDeg)).toBeGreaterThan(
      150
    );

    // Walk across the slope and re-audit
    await page.keyboard.down('KeyC');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(600);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyC');
    await page.waitForTimeout(700);

    const walkSlopeAudit = await page.evaluate(() =>
      (window as any).__GAME_DEBUG__.getIKAnatomyAudit()
    );
    console.log('[IK WALK SLOPE AUDIT]', JSON.stringify(walkSlopeAudit));
    await page.screenshot({ path: path.join(RENDERS_DIR, 'ik-03-walk-slope.png') });
    expect(walkSlopeAudit).not.toBeNull();
    expect(walkSlopeAudit.anatomyValid).toBe(true);
    expect(pageErrors).toEqual([]);
  });
});
