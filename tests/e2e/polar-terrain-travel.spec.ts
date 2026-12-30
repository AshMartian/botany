import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { ready, travel, snapshot } from './helpers/excavatorReview';
for (const pole of ['north', 'south'] as const)
  test(`walks through the ${pole} pole on continuous ground and retains terrain and resources after reload`, async ({
    page,
    context,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/?quality=' + (info.project.use.hasTouch ? 'low' : 'balanced'));
    if (info.project.use.hasTouch) await page.getByRole('button', { name: /^play/i }).first().tap();
    else await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);
    await travel(page, 0, pole === 'north' ? 2 : 9214);
    const before = await snapshot(page);
    await page.evaluate((pole) => {
      const camera = (window as any).camera;
      window.scene.getMeshByName(
        camera.meshHead.name.replace('playerHead_', 'playerFoot_')
      )!.rotation.y = pole === 'north' ? Math.PI : 0;
      camera.meshHead.rotation.x = 0.25;
    }, pole);
    const proof = () =>
      page.evaluate(() => {
        const s = (window as any).__GAME_DEBUG__.getState();
        return {
          ...s,
          px: s.playerPosition.x + s.terrainOrigin.x,
          pz: s.playerPosition.z + s.terrainOrigin.z,
        };
      });
    const start = await proof();
    expect(start.terrainChart).toBe(pole);
    if (info.project.use.hasTouch) {
      const cdp = await context.newCDPSession(page),
        r = (await page.getByLabel('Movement joystick').boundingBox())!;
      const p = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ ...p, y: p.y - 52 }],
      });
      try {
        await expect
          .poll(
            async () => {
              const s = await proof();
              return pole === 'north' ? s.pz < -0.75 : s.pz > 0.75;
            },
            { timeout: 25000 }
          )
          .toBe(true);
      } finally {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      }
    } else {
      await page.keyboard.down('KeyW');
      try {
        await expect
          .poll(
            async () => {
              const s = await proof();
              return pole === 'north' ? s.pz < -0.75 : s.pz > 0.75;
            },
            { timeout: 25000 }
          )
          .toBe(true);
      } finally {
        await page.keyboard.up('KeyW');
      }
    }
    await page.waitForTimeout(700);
    const crossed = await proof();
    expect(crossed.terrainChart).toBe(pole);
    expect(crossed.loadedChunkCount).toBeGreaterThanOrEqual(9);
    const contact = await page.evaluate(() => {
      const s = (window as any).__GAME_DEBUG__.getState(),
        p = s.playerPosition;
      return { foot: p.y - 0.89, ground: window.terrainManager!.sampleHeightAtEngine(p.x, p.z)?.y };
    });
    expect(contact.ground).toBeDefined();
    expect(Math.abs(contact.foot - contact.ground!)).toBeLessThan(0.25);
    await page.screenshot({ path: info.outputPath(`${pole}-crossed.png`) });
    expect(await snapshot(page)).toEqual(before);
    // The normal position saver must reflect longitude onto the other hemisphere.
    await expect
      .poll(
        () =>
          page.evaluate(
            () => JSON.parse(localStorage.getItem('playerGlobalPosition') ?? 'null')?.position?.x
          ),
        { timeout: 15000 }
      )
      .toBeGreaterThan(0.35);
    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('playerGlobalPosition')!)
    );
    expect(saved.position.x).toBeLessThan(0.65);
    await page.reload();
    if (info.project.use.hasTouch) await page.getByRole('button', { name: /^play/i }).first().tap();
    else await page.getByRole('button', { name: /^play/i }).first().click();
    await ready(page);
    expect(await snapshot(page)).toEqual(before);
    const reload = await proof();
    expect(reload.terrainChart).toBe(pole);
    await page.screenshot({ path: info.outputPath(`${pole}-reloaded.png`) });
    expect(errors).toEqual([]);
    fs.writeFileSync(
      info.outputPath('pole-travel.json'),
      JSON.stringify({ start, crossed, contact, saved, reload, before, errors }, null, 2)
    );
  });
