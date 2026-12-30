import { test, expect } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { setupScenario, getBenchmarkState } from '../../scripts/bench/scenarios.mjs';
import { captureUi, countUiClicks } from '../e2e/helpers/uiAudit';
import { writeFile } from 'node:fs/promises';

test('native update stays in the world, reports failure and safely resumes after one retry', async ({
  page,
  context,
  baseURL,
}, info) => {
  await context.addInitScript(() => {
    const state: any = { installed: false, restarts: 0, downloads: 0 };
    (window as any).__nativeQA = state;
    (window as any).isTauri = true;
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        if (command === 'native_update_channel') return true;
        if (command === 'native_update_check')
          return { version: '0.0.3', installed: state.installed };
        if (command === 'native_update_install') {
          state.downloads++;
          return new Promise<void>((resolve, reject) => {
            state.complete = () => {
              state.installed = true;
              resolve();
            };
            state.fail = () => reject(Error('bad signature'));
          });
        }
        if (command === 'native_update_restart') {
          state.restarts++;
          return;
        }
        throw Error('Unexpected native command: ' + command);
      },
    };
  });
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
  await setupScenario(page, {
    scenarioId: 'starter',
    seed: 42,
    url: baseURL!,
    quality: 'low',
    isolatedContext: true,
  });
  const touch = info.project.name.startsWith('touch');
  if (touch) await page.touchscreen.tap(300, 250);
  const before = await getBenchmarkState(page);
  const notice = page.getByRole('group', { name: 'Game update' });
  await expect(notice).toBeVisible();
  await captureUi(page, info, 'available.png');
  const counter = await countUiClicks(page);
  const activate = async (name: string) =>
    touch
      ? notice.getByRole('button', { name, exact: true }).tap()
      : notice.getByRole('button', { name, exact: true }).click();
  await activate('Update');
  await expect(notice.getByRole('button', { name: 'Updating…', exact: true })).toBeDisabled();
  await captureUi(page, info, 'downloading.png');
  if (touch) {
    const overlap = await notice.evaluate((el) => {
      const a = el.getBoundingClientRect();
      return ['#controller_box_move', '.touch-actions'].some((selector) => {
        const b = document.querySelector(selector)!.getBoundingClientRect();
        return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      });
    });
    expect(overlap).toBe(false);
  }
  await page.evaluate(() => (window as any).__nativeQA.fail());
  await expect(notice.getByRole('status')).toHaveText('Update failed. Try again.');
  await captureUi(page, info, 'failed.png');
  await activate('Update');
  await expect.poll(() => page.evaluate(() => (window as any).__nativeQA.downloads)).toBe(2);
  if (touch) await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  const missionMenu = page.getByRole('button', { name: 'Open mission menu', exact: true });
  if (touch) await missionMenu.tap();
  else await missionMenu.click();
  await page.evaluate(() => (window as any).__nativeQA.complete());
  await expect(notice).toBeHidden();
  expect(await page.evaluate(() => (window as any).__nativeQA.restarts)).toBe(0);
  const resume = page.getByRole('button', { name: 'Resume mission', exact: true });
  if (touch) await resume.tap();
  else await resume.click();
  await expect(notice.getByRole('status')).toHaveText('Ready to restart');
  await captureUi(page, info, 'ready-restart.png');
  await activate('Restart');
  await expect.poll(() => page.evaluate(() => (window as any).__nativeQA.restarts)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('terraform-native-resume'))).toBe('1');
  await captureUi(page, info, 'restarting.png');
  const clicks = await counter.count();
  await counter.stop();
  expect(clicks).toBe(touch ? 6 : 5);
  const measurements = await notice.locator('button').evaluateAll((nodes) =>
    nodes.map((node) => {
      const r = node.getBoundingClientRect();
      return {
        text: node.textContent?.trim(),
        label: node.getAttribute('aria-label'),
        width: r.width,
        height: r.height,
      };
    })
  );
  for (const m of measurements) {
    expect(m.width).toBeGreaterThanOrEqual(44);
    expect(m.height).toBeGreaterThanOrEqual(44);
  }
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => (window as any).__GAME_DEBUG__?.getState()?.isPlayerSpawned), {
      timeout: 60_000,
    })
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => (window as any).__GAME_PERF__?.getReadiness()?.ready), {
      timeout: 60_000,
    })
    .toBe(true);
  const resumed = await getBenchmarkState(page);
  expect(resumed.structureIds).toEqual(before.structureIds);
  expect(resumed.game.placedBuildingCount).toBe(6);
  expect(await page.evaluate(() => localStorage.getItem('terraform-native-resume'))).toBeNull();
  await captureUi(page, info, 'resumed.png');
  // Keyboard dismissal returns focus to gameplay without navigating or saving.
  await notice.getByRole('button', { name: 'Dismiss update' }).focus();
  await expect(notice.getByRole('button', { name: 'Dismiss update' })).toBeFocused();
  await captureUi(page, info, 'keyboard-focus.png');
  await page.keyboard.press('Enter');
  await expect(notice).toBeHidden();
  await expect(page.locator('#canvas')).toBeFocused();
  await writeFile(
    info.outputPath('actions.json'),
    JSON.stringify(
      {
        device: info.project.name,
        setup: 'synthetic starter fixture, mocked native IPC; actual world and persistence',
        clicks,
        waits: ['download', 'failure', 'download retry', 'deferred restart'],
        actions: [
          'Update',
          'retry Update',
          ...(touch ? ['Open navigation'] : []),
          'Open mission menu',
          'Resume mission',
          'Restart',
        ],
        measurements,
      },
      null,
      2
    )
  );
});
