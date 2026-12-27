#!/usr/bin/env node
/**
 * Ratchet for the live simulation audit. Known design gaps may disappear, but
 * they cannot expand to additional sources or hide failed/missing scenarios.
 * This checks audit coverage/findings; it does not independently prove costs.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REQUIRED_SCENARIOS = Object.freeze([
  'bootstrap_to_first_settler',
  'dry_lens_exhaustion',
  'junction_reroute_and_storage',
  'brownout_and_settler_power_gap',
  'free_cargo_exploit_check',
  'full_inventory_backpressure',
  'registry_smoke_coverage',
]);

const KNOWN_WARNINGS = Object.freeze([
  {
    source: 'registry',
    code: 'registry-missing-machine-def',
    message:
      /^Blueprint "rover_pad_01" \([^)]*\) has no explicit MachineRegistry entry \(will use fallback console\)\.$/,
  },
  { source: 'brownout_and_settler_power_gap', code: 'gap-settlers-ignore-blackout' },
  { source: 'free_cargo_exploit_check', code: 'exploit-free-cargo-loop' },
]);
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function checkSimulationAudit(audit) {
  const failures = [];
  const knownWarnings = [];
  const counts = new Map();
  const seenScenarios = new Set();

  function inspectFindings(source, findings) {
    if (!Array.isArray(findings)) {
      failures.push(`${source}: findings must be an array`);
      return;
    }
    for (const finding of findings) {
      if (
        !object(finding) ||
        typeof finding.code !== 'string' ||
        !finding.code ||
        typeof finding.message !== 'string' ||
        !finding.message ||
        !Number.isInteger(finding.tick) ||
        finding.tick < 0 ||
        !['error', 'warning', 'info'].includes(finding.severity)
      ) {
        failures.push(`${source}: malformed finding`);
        continue;
      }
      if (finding.severity === 'error') {
        failures.push(`${source}: hard error ${finding.code}: ${finding.message}`);
      } else if (finding.severity === 'warning') {
        const allowed = KNOWN_WARNINGS.find(
          (rule) =>
            rule.source === source &&
            rule.code === finding.code &&
            (!rule.message || rule.message.test(finding.message))
        );
        if (!allowed) {
          failures.push(`${source}: unexpected warning ${finding.code}: ${finding.message}`);
          continue;
        }
        const key = `${source}/${finding.code}`;
        const count = (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        if (count > 1) failures.push(`${source}: known warning ${finding.code} exceeds budget 1`);
        knownWarnings.push({ source, ...finding });
      }
    }
  }

  if (!object(audit) || audit.passed !== true) failures.push('Audit must report passed: true');
  if (!object(audit?.registryAudit)) {
    failures.push('Missing registry audit');
  } else {
    for (const name of ['blueprintCount', 'recipeCount', 'machineCount']) {
      if (!Number.isInteger(audit.registryAudit[name]) || audit.registryAudit[name] < 0)
        failures.push(`Registry ${name} must be a nonnegative integer`);
    }
    inspectFindings('registry', audit.registryAudit.findings);
  }
  if (!Array.isArray(audit?.reports)) {
    failures.push('Scenario reports must be an array');
  } else {
    for (const report of audit.reports) {
      if (!object(report) || typeof report.id !== 'string' || !report.id) {
        failures.push('Malformed scenario identity');
        continue;
      }
      if (seenScenarios.has(report.id)) failures.push(`Duplicate scenario ${report.id}`);
      seenScenarios.add(report.id);
      if (report.passed !== true) failures.push(`${report.id}: scenario did not pass`);
      if (!Number.isInteger(report.ticksRun) || report.ticksRun <= 0)
        failures.push(`${report.id}: scenario must execute positive ticks`);
      if (!Number.isFinite(report.durationMs) || report.durationMs < 0)
        failures.push(`${report.id}: invalid duration`);
      inspectFindings(report.id, report.findings);
    }
  }
  for (const id of REQUIRED_SCENARIOS) {
    if (!seenScenarios.has(id)) failures.push(`Missing required scenario ${id}`);
  }
  return {
    status: failures.length ? 'fail' : 'pass',
    exitCode: failures.length ? 1 : 0,
    scenarioCount: seenScenarios.size,
    knownWarnings,
    failures,
  };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('node scripts/bench/check-sim-audit.mjs [test-results/sim-audit.json]');
    return;
  }
  if (args.length > 1 || args.some((arg) => arg.startsWith('--')))
    throw Error('Expected one optional audit JSON path');
  const file = path.resolve(args[0] ?? 'test-results/sim-audit.json');
  const audit = JSON.parse(await readFile(file, 'utf8'));
  const result = checkSimulationAudit(audit);
  console.log(JSON.stringify({ file, ...result }, null, 2));
  process.exitCode = result.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Simulation audit ratchet could not read/validate input: ${error.message}`);
    process.exitCode = 2;
  });
}
