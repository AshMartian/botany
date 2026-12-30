import { expect, it } from 'vitest';
import { AtlasStartupMetrics } from '@/models/navigation/AtlasStartupMetrics';
it('retains bounded peak/total attribution independently of first-frame latency and caller mutation', () => {
  let now = 0;
  const startup = new AtlasStartupMetrics(() => now);
  startup.measure('engine', () => {
    now += 80;
  });
  now += 20;
  startup.firstFrame();
  for (let i = 0; i < 100; i++)
    startup.measure('overview-upload', () => {
      now += 1;
    });
  startup.firstFrame();
  const snapshot = startup.diagnostics();
  expect(snapshot.firstFrameMs).toBe(100);
  expect(Object.keys(snapshot.stages)).toHaveLength(2);
  expect(snapshot.stages.engine).toEqual({ count: 1, totalMs: 80, maxMs: 80, lastMs: 80 });
  expect(snapshot.stages['overview-upload'].count).toBe(100);
  snapshot.stages.engine.maxMs = -1;
  expect(startup.diagnostics().stages.engine.maxMs).toBe(80);
});
