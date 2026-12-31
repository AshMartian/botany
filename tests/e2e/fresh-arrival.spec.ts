import { devices, expect, test, type Locator } from '@playwright/test';
import { captureUi, countUiClicks } from './helpers/uiAudit';

for (const touch of [false, true]) {
  test.describe(touch ? 'tablet' : 'desktop', () => {
    const { viewport, deviceScaleFactor, userAgent, isMobile, hasTouch } =
      devices['iPad Pro 11 landscape'];
    test.use(
      touch
        ? { viewport, deviceScaleFactor, userAgent, isMobile, hasTouch }
        : { viewport: { width: 1280, height: 800 } }
    );

    test('first Play starts Pioneer before the HUD, then lands and reloads directly', async ({
      page,
    }, info) => {
      test.setTimeout(180_000);
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const activate = (control: Locator) => (touch ? control.tap() : control.click());
      const play = page.getByRole('button', { name: /^play\s*↗$/i });
      const skip = page.getByRole('button', { name: /Choose landing site|Skip to landing/i });
      const atlas = page.locator('.orbital-map[data-arrival="true"]');
      const hud = page.getByTestId('field-survey');
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await play.waitFor();
      const inputs = await countUiClicks(page, touch);
      // A final visibility assertion alone misses a HUD that appears briefly
      // during the first anchor write, before the launch overlay takes over.
      const trace = await page.evaluateHandle(() => {
        const events: {
          time: number;
          hud: boolean;
          launch: boolean;
          orbit: boolean;
          loading: boolean;
        }[] = [];
        const visible = (selector: string) =>
          !!document.querySelector(selector)?.getClientRects().length;
        const observer = new MutationObserver(() => {
          const hud = visible('[data-testid="field-survey"]');
          const launch = visible('.arrival');
          const orbit = visible('.orbital-map[data-arrival="true"]');
          const loading = visible('#loading_overlay');
          const prior = events.at(-1);
          if (
            prior &&
            prior.hud === hud &&
            prior.launch === launch &&
            prior.orbit === orbit &&
            prior.loading === loading
          )
            return;
          events.push({ time: performance.now(), hud, launch, orbit, loading });
        });
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['style'],
        });
        return { events, stop: () => observer.disconnect() };
      });
      await activate(play);
      await expect(skip).toBeVisible({ timeout: 60_000 });
      await captureUi(page, info, 'launch.png');
      await activate(skip);
      await expect(atlas).toBeVisible();
      const land = atlas.getByRole('button', { name: 'Land here', exact: true });
      const risk = atlas.locator('.atlas-sidebar section').first().getByRole('checkbox');
      // Suggestions depend on an optional elevation overview. At the highest
      // planning waterline even an unverified site needs acknowledgement.
      const details = atlas.locator('summary').filter({ hasText: 'Planning water' });
      await activate(details);
      const level = atlas.locator('#future-water');
      const width = await level.evaluate((el) => el.clientWidth);
      const position = { x: width - 5, y: 8 };
      if (touch) await level.tap({ position });
      else await level.click({ position });
      await expect(level).toHaveValue('512');
      await activate(details);
      await expect(risk).toHaveAccessibleName(
        /Accept future flood exposure|Land with unverified elevation/
      );
      console.log('Landing acknowledgement', await risk.locator('..').innerText());
      await expect(land).toBeDisabled();
      await activate(risk);
      await expect(land).toBeEnabled();
      await captureUi(page, info, 'orbit.png');
      const before = await trace.evaluate(({ events }) => events);
      expect(before.some((event) => event.loading)).toBe(true);
      expect(before.some((event) => event.launch)).toBe(true);
      expect(before.some((event) => event.orbit)).toBe(true);
      expect(before.some((event) => event.hud)).toBe(false);
      await activate(land);
      await expect(hud).toBeVisible({ timeout: 60_000 });
      await trace.evaluate(({ stop }) => stop());
      console.log('Fresh arrival', await trace.evaluate(({ events }) => events));
      await trace.dispose();
      await captureUi(page, info, 'landed.png');
      const nav = page.getByRole('button', { name: 'Open navigation', exact: true });
      if (await nav.isVisible()) await activate(nav);
      await activate(page.getByRole('button', { name: 'Open performance panel' }));
      await expect(page.getByRole('button', { name: 'Start capture' })).toBeVisible();
      await captureUi(page, info, 'performance.png');
      console.log('Fresh Play through performance inputs', await inputs.count());
      await inputs.stop();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await activate(play);
      await expect(hud).toBeVisible({ timeout: 60_000 });
      await expect(skip).toBeHidden();
      await expect(atlas).toBeHidden();
      await captureUi(page, info, 'reloaded.png');
      expect(errors).toEqual([]);
    });
  });
}
