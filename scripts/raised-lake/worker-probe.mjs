import { createHash } from 'node:crypto';
const authority = (page) =>
  page.evaluate(() => {
    const s = window.__RAISED_LAKE__.getState();
    return {
      paused: s.paused,
      stats: s.stats,
      bed: Array.from(s.bed),
      depth: Array.from(s.depth),
      flowX: Array.from(s.flowX),
      flowZ: Array.from(s.flowZ),
    };
  });
export async function probeLakeWorkerScope(page) {
  const before = await authority(page);
  if (!before.paused) throw Error('Worker scope probe requires paused authority');
  const worker =
    page.workers().find((w) => /water.*worker|worker.*\.js/i.test(w.url())) || page.workers()[0];
  if (!worker) return { available: false, reason: 'No dedicated worker exposed by Playwright' };
  const result = await worker.evaluate(() => {
    const rawMs = [];
    let checksum = 0;
    for (let sample = 0; sample < 7; sample++) {
      const start = performance.now();
      for (let i = 1; i <= 500_000; i++) checksum += Math.sqrt(i + sample) % 11;
      rawMs.push(performance.now() - start);
    }
    return { rawMs, checksum, url: self.location.href, globalType: self.constructor.name };
  });
  const after = await authority(page);
  const digest = (s) => createHash('sha256').update(JSON.stringify(s)).digest('hex');
  const beforeSHA256 = digest(before),
    afterSHA256 = digest(after);
  if (beforeSHA256 !== afterSHA256)
    throw Error('Paused model authority changed during non-authority worker probe');
  return {
    available: true,
    ...result,
    beforeSHA256,
    afterSHA256,
    authorityUnchanged: true,
    scope:
      'Fixed local arithmetic only in identified paused worker; main/worker slowdown ratios are noisy host observations, not device or GPU calibration.',
  };
}
