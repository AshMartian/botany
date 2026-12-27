import { calibrateCpu, verifyCpuCalibration } from './calibration.mjs';

export const CALIBRATION_LIMITS = Object.freeze({
  targetTolerance: 0.03,
  maxDrift: 0.1,
  maxSpread: 0.2,
});
async function probe(browser, operation) {
  if (browser.contexts().length) throw Error('CPU probe requires no running game contexts');
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    return await operation(page, cdp);
  } finally {
    await context.close();
  }
}
export function calibrateTrial(browser, profile, calibrate = calibrateCpu) {
  return probe(browser, (page, cdp) =>
    calibrate(page, cdp, { id: profile, ...CALIBRATION_LIMITS })
  );
}
export function verifyTrial(browser, calibration, verify = verifyCpuCalibration) {
  return probe(browser, (page, cdp) => verify(page, cdp, calibration));
}
