import fs from 'node:fs/promises';
import path from 'node:path';
import {
  actualEntry,
  nativeReady,
  settlePlayerSave,
  reloadVerifier,
  requireContinuation,
} from './conveyor-common.mjs';
export default (options) => {
  requireContinuation(options);
  return {
    mode: 'fixture',
    timeout: 180000,
    hypothesis:
      'A separate bounded CDP trace attributes current ordinary cold craft/map action stalls without repeating material actions or changing clocks.',
    async run(qa) {
      const { page, activate: a } = qa;
      await actualEntry(qa, 'trace-entry');
      await nativeReady(qa);
      const initial = await qa.state();
      const session = await page.context().newCDPSession(page);
      let stream;
      const complete = new Promise((resolve) => session.once('Tracing.tracingComplete', resolve));
      await session.send('Tracing.start', {
        transferMode: 'ReturnAsStream',
        categories:
          'devtools.timeline,v8.execute,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack,disabled-by-default-v8.cpu_profiler,blink.user_timing',
      });
      let stopped = false;
      const stop = async () => {
        if (!stopped) {
          stopped = true;
          await session.send('Tracing.end');
        }
      };
      const safety = setTimeout(() => void stop(), 10000);
      try {
        const start = Date.now();
        await page.evaluate(() => performance.mark('audit-craft-input'));
        await qa.tool('Craft');
        await page.waitForTimeout(1000);
        const close = page.getByRole('button', { name: 'Close build menu', exact: true });
        if (await close.isVisible()) await a(close);
        await qa.walk();
        const map = page.getByRole('button', { name: 'Open orbital atlas', exact: true });
        if (!(await map.isVisible()))
          await a(page.getByRole('button', { name: 'Open navigation', exact: true }));
        await page.evaluate(() => performance.mark('audit-atlas-input'));
        await a(map);
        await page.waitForTimeout(Math.max(0, 10000 - (Date.now() - start)));
      } finally {
        clearTimeout(safety);
        await stop();
        stream = (await complete).stream;
        const chunks = [];
        for (;;) {
          const result = await session.send('IO.read', { handle: stream });
          chunks.push(
            result.base64Encoded ? Buffer.from(result.data, 'base64') : Buffer.from(result.data)
          );
          if (result.eof) break;
        }
        await session.send('IO.close', { handle: stream });
        await fs.writeFile(path.join(qa.out, 'interaction-trace.json'), Buffer.concat(chunks));
        await session.detach();
      }
      await qa.checkpoint('trace-atlas-open');
      await a(page.getByRole('button', { name: 'Close atlas', exact: true }));
      await qa.walk();
      await settlePlayerSave(qa);
      const final = await qa.state();
      qa.check(
        'diagnostic-no-production-actions',
        JSON.stringify(initial.production) === JSON.stringify(final.production) &&
          JSON.stringify(initial.inventory) === JSON.stringify(final.inventory),
        { before: initial.production, after: final.production }
      );
      qa.note(
        'Separate trace, not performance acceptance. Main+worker trace categories and JS samples requested; actual process coverage must be checked offline. No material/order input.'
      );
    },
    afterReload: reloadVerifier({ ...options, 'material-only': 'true' }),
  };
};
