import fs from 'node:fs/promises';
import path from 'node:path';
async function state(page) {
  return page.evaluate(async () => {
    const v = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore();
    const n = (await import('/src/stores/notificationStore.ts')).useNotificationStore();
    return {
      mode: v.mode,
      confirmed: v.confirmed,
      pending: v.pending,
      failed: v.failed,
      message: v.storageMessage,
      queue: JSON.parse(JSON.stringify(n.queue)),
      faultCalls: window.__cameraUiFault.calls,
    };
  });
}
async function capture(qa, name) {
  await qa.page.waitForTimeout(180);
  const s = await state(qa.page);
  await qa.page.screenshot({ path: path.join(qa.out, name + '.png') });
  await fs.writeFile(path.join(qa.out, name + '.json'), JSON.stringify(s, null, 2));
  qa.log('ui-only-camera-feedback', { name, observed: s });
  return s;
}
async function inject(page, action) {
  return page.evaluate((a) => window.__cameraUiFault[a](), action);
}
export default {
  mode: 'fixture',
  touch: true,
  timeout: 65000,
  hypothesis:
    'In an isolated appearance fixture, a rejected camera preference reverts the selected mode and displays accessible feedback; repeated desktop V failure deduplicates and prioritizes the notice, successful retry preserves the queued quest, and mobile Retry disables while saving then clears on success.',
  async run(qa) {
    if (!qa.resumed || !qa.touch)
      throw Error('This UI-only fixture requires --resume, --prior-report and --profile=touch.');
    qa.note(
      'UI-only fault fixture on a disposable clone of touch-07 checkpoint. No movement/economy/clock claims. Desktop V uses trusted keyboard in a touch-capable context at 1280x800. Mobile error appearance uses trusted touch at 390x844 and 844x390. Setup assistance temporarily switches responsive app.isMobile, inserts one session-only quest notice, and intercepts only camera preference save entry to reject/hold it before a transaction. All original methods are restored in finally. These injected failures do not establish an actual backend outage.'
    );
    await qa.page.evaluate(async () => {
      const v = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore();
      const n = (await import('/src/stores/notificationStore.ts')).useNotificationStore();
      const app = (await import('/src/stores/appStore.ts')).useAppStore();
      const client = (await import('/src/services/GameSaves.ts')).deviceSaves();
      const originalSet = v.setMode,
        originalCommand = client.withRoomCommand,
        wasMobile = app.isMobile;
      let cameraCall = false,
        mode = 'fail',
        held;
      const fixture = {
        calls: 0,
        quest: n.notify('quest', 'Fixture quest complete', 'Preserve this queued quest'),
        fail() {
          mode = 'fail';
        },
        hold() {
          mode = 'hold';
        },
        release() {
          mode = 'pass';
          held?.();
          held = undefined;
        },
        desktop() {
          app.isMobile = false;
        },
        mobile() {
          app.isMobile = true;
        },
        restore() {
          mode = 'pass';
          held?.();
          held = undefined;
          v.setMode = originalSet;
          client.withRoomCommand = originalCommand;
          app.isMobile = wasMobile;
          delete window.__cameraUiFault;
        },
      };
      v.setMode = function (...args) {
        cameraCall = true;
        try {
          return originalSet.apply(this, args);
        } finally {
          cameraCall = false;
        }
      };
      client.withRoomCommand = function (...args) {
        if (!cameraCall) return originalCommand.apply(this, args);
        fixture.calls++;
        if (mode === 'fail') return Promise.reject(Error('Declared UI-only camera save fault'));
        if (mode === 'hold')
          return new Promise((resolve, reject) => {
            held = () => Promise.resolve(originalCommand.apply(this, args)).then(resolve, reject);
          });
        return originalCommand.apply(this, args);
      };
      window.__cameraUiFault = fixture;
    });
    try {
      await qa.page.setViewportSize({ width: 1280, height: 800 });
      await inject(qa.page, 'desktop');
      await qa.page.locator('#canvas').focus();
      const before = await state(qa.page);
      await qa.page.keyboard.press('KeyV');
      await qa.page.waitForFunction(async () => {
        const v = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore();
        return v.failed && !v.saving;
      });
      const failed = await capture(qa, 'desktop-v-failure');
      qa.check(
        'desktop-failure-reverts-confirmed-mode',
        failed.mode === before.confirmed && failed.failed,
        failed
      );
      qa.check(
        'desktop-error-prioritizes-quest',
        failed.queue[0]?.title === 'Camera view not saved' &&
          failed.queue.some((n) => n.title === 'Fixture quest complete'),
        failed.queue
      );
      qa.check(
        'desktop-error-rendered',
        await qa.page.getByText('Camera view not saved', { exact: true }).isVisible(),
        null
      );
      await qa.page.keyboard.press('KeyV');
      await qa.page.waitForTimeout(120);
      const repeated = await state(qa.page);
      qa.check(
        'desktop-failure-deduped',
        repeated.queue.filter((n) => n.title === 'Camera view not saved').length === 1 &&
          repeated.faultCalls === 2,
        repeated
      );
      await inject(qa.page, 'release');
      await qa.page.keyboard.press('KeyV');
      await qa.page.waitForFunction(async () => {
        const v = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore();
        return !v.failed && !v.saving;
      });
      const recovered = await capture(qa, 'desktop-v-recovered');
      qa.check(
        'desktop-retry-clears-only-camera-error',
        !recovered.queue.some((n) => n.title === 'Camera view not saved') &&
          recovered.queue.some((n) => n.title === 'Fixture quest complete') &&
          recovered.mode !== before.mode,
        recovered
      );
      await qa.page.setViewportSize({ width: 390, height: 844 });
      await inject(qa.page, 'mobile');
      await inject(qa.page, 'fail');
      await qa.activate(qa.page.getByRole('button', { name: 'Open navigation', exact: true }));
      await qa.page.waitForTimeout(200);
      await qa.activate(qa.page.getByRole('button', { name: /Player camera, View:/ }));
      await qa.page.getByRole('alert').filter({ hasText: 'Could not save camera view' }).waitFor();
      const touchFailed = await capture(qa, 'touch-portrait-retry');
      qa.check(
        'touch-failure-reverts-confirmed-mode',
        touchFailed.mode === recovered.mode && touchFailed.failed,
        touchFailed
      );
      const retry = qa.page.getByRole('button', { name: 'Retry', exact: true });
      qa.check('touch-retry-enabled', await retry.isEnabled(), await retry.boundingBox());
      await inject(qa.page, 'hold');
      await qa.activate(retry);
      const saving = qa.page.getByRole('button', { name: 'Saving…', exact: true });
      await saving.waitFor();
      const pending = await capture(qa, 'touch-portrait-saving');
      qa.check(
        'touch-saving-disabled',
        (await saving.isDisabled()) && pending.pending === 1,
        pending
      );
      const box = await saving.boundingBox();
      qa.check('touch-saving-target-at-least44px', box.height >= 44, box);
      await qa.page.setViewportSize({ width: 844, height: 390 });
      await capture(qa, 'touch-landscape-saving');
      const r = await saving.boundingBox();
      qa.check(
        'touch-landscape-feedback-in-viewport',
        r.x >= 0 && r.y >= 0 && r.x + r.width <= 844 && r.y + r.height <= 390,
        r
      );
      await inject(qa.page, 'release');
      await qa.page.waitForFunction(async () => {
        const v = (await import('/src/stores/playerCameraStore.ts')).usePlayerCameraStore();
        return !v.saving && !v.failed;
      });
      await capture(qa, 'touch-landscape-recovered');
      qa.check(
        'touch-retry-clears-error',
        (await qa.page.locator('.camera-error').count()) === 0,
        await state(qa.page)
      );
    } finally {
      await qa.page.evaluate(() => window.__cameraUiFault?.restore());
      await qa.page.setViewportSize({ width: 390, height: 844 });
    }
    qa.check(
      'save-method-intercepts-restored',
      await qa.page.evaluate(() => !window.__cameraUiFault),
      null
    );
  },
};
