import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
// Mounts the actual Crosshair + Tooltip under actual #level/app typography.
// UI fixture only: no game physics, interactions or paid progression are inferred.
test('world inspect prompt keeps the rover name readable within the viewport', async ({
  page,
}, info) => {
  test.skip(!['desktop', 'compact'].includes(info.project.name), 'Measured at1280and320 as scoped');
  const directory = path.resolve(
    process.env.ORE_UX_EVIDENCE_DIR || 'playtest-results/ore-ux-final-integration'
  );
  mkdirSync(directory, { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/tests/fixtures/world-prompt.html');
  await expect(page.locator('.crosshair-tooltip .text')).toHaveText('Open Terr-D Dumptruck Rover');
  const observations: any[] = [];
  for (const working of [false, true]) {
    await page.evaluate(async (mode) => {
      await (window as any).promptFixture.set('Open Terr-D Dumptruck Rover', mode);
    }, working);
    await expect(page.locator('.crosshair-tooltip')).toHaveClass(
      working ? /working/ : /^(?!.*working)/
    );
    const data = await page.locator('.crosshair-tooltip').evaluate((element) => {
      const text = element.querySelector('.text'),
        key = element.querySelector('.key');
      if (!text || !key || !text.firstChild) throw new Error('Prompt fixture content missing');
      const box = element.getBoundingClientRect(),
        kb = key.getBoundingClientRect(),
        style = getComputedStyle(text);
      const lines = document.createRange();
      lines.selectNodeContents(text);
      const lineCount = new Set([...lines.getClientRects()].map((r) => Math.round(r.top * 10)))
        .size;
      const token = document.createRange(),
        index = (text.textContent ?? '').indexOf('Terr-D');
      token.setStart(text.firstChild, index);
      token.setEnd(text.firstChild, index + 6);
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        width: box.width,
        height: box.height,
        vw: innerWidth,
        vh: innerHeight,
        lineCount,
        tokenFragments: token.getClientRects().length,
        keyWidth: kb.width,
        letterSpacing: style.letterSpacing,
        textTransform: style.textTransform,
        overflow: element.scrollWidth - element.clientWidth,
      };
    });
    expect(data.left).toBeGreaterThanOrEqual(0);
    expect(data.right).toBeLessThanOrEqual(data.vw);
    expect(data.top).toBeGreaterThanOrEqual(0);
    expect(data.bottom).toBeLessThanOrEqual(data.vh);
    expect(data.lineCount).toBeLessThanOrEqual(2);
    expect(data.tokenFragments).toBe(1);
    expect(data.keyWidth).toBeGreaterThanOrEqual(20);
    expect(data.overflow).toBeLessThanOrEqual(1);
    expect(data.textTransform).toBe('none');
    expect(['normal', '0px']).toContain(data.letterSpacing);
    observations.push({ working, ...data });
    await page.screenshot({
      path: path.join(
        directory,
        `${info.project.name}-world-prompt-${working ? 'tool' : 'inspect'}.png`
      ),
    });
  }
  const files = [
    'src/views/gui/CrosshairTooltip.vue',
    'src/views/gui/Crosshair.vue',
    'src/styles/app.sass',
  ];
  writeFileSync(
    path.join(directory, `${info.project.name}-world-prompt.json`),
    JSON.stringify(
      {
        scope: 'Real component/global-style layout fixture only',
        observations,
        pageErrors: errors,
        sourceHashes: Object.fromEntries(
          files.map((file) => [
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
