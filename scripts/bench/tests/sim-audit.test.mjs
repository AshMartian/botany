import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkSimulationAudit, REQUIRED_SCENARIOS } from '../check-sim-audit.mjs';

const archived = JSON.parse(
  readFileSync(
    new URL('../../../docs/gameplay-v1/final-acknowledged-storage-audit.json', import.meta.url),
    'utf8'
  )
);
const fixture = () => structuredClone(archived);

test('accepts the acknowledged seven-scenario report with its three known warnings', () => {
  const result = checkSimulationAudit(fixture());
  assert.equal(result.status, 'pass');
  assert.equal(result.exitCode, 0);
  assert.equal(result.knownWarnings.length, 3);
  assert.equal(result.scenarioCount, 7);
});

test('closing a known warning passes without requiring its continued existence', () => {
  const report = fixture();
  report.registryAudit.findings = [];
  for (const row of report.reports) row.findings = [];
  const result = checkSimulationAudit(report);
  assert.equal(result.status, 'pass');
  assert.equal(result.knownWarnings.length, 0);
});

for (const id of REQUIRED_SCENARIOS) {
  test(`requires passing scenario ${id}`, () => {
    const missing = fixture();
    missing.reports = missing.reports.filter((row) => row.id !== id);
    assert.equal(checkSimulationAudit(missing).status, 'fail');
    const failed = fixture();
    failed.reports.find((row) => row.id === id).passed = false;
    assert.equal(checkSimulationAudit(failed).status, 'fail');
  });
}

test('requires successful top-level audit and actual scenario ticks', () => {
  for (const mutate of [
    (r) => (r.passed = false),
    (r) => delete r.passed,
    (r) => (r.reports[0].ticksRun = 0),
    (r) => (r.reports[0].durationMs = NaN),
    (r) => (r.reports[0].passed = 'true'),
  ]) {
    const report = fixture();
    mutate(report);
    assert.equal(checkSimulationAudit(report).status, 'fail');
  }
});

test('hard errors fail even if all passed flags are true and the code is allowlisted', () => {
  const report = fixture();
  report.registryAudit.findings[0].severity = 'error';
  assert.equal(checkSimulationAudit(report).status, 'fail');
  const scenarioError = fixture();
  scenarioError.reports[0].findings.push({
    code: 'invariant-ice-overdraw',
    severity: 'error',
    tick: 1,
    message: 'Overdraw',
  });
  assert.equal(checkSimulationAudit(scenarioError).status, 'fail');
});

test('new warning codes fail in either the registry or a scenario', () => {
  for (const source of ['registry', 'scenario']) {
    const report = fixture();
    const findings =
      source === 'registry' ? report.registryAudit.findings : report.reports[0].findings;
    findings.push({ code: 'new-balance-gap', severity: 'warning', tick: 0, message: 'New gap' });
    assert.equal(checkSimulationAudit(report).status, 'fail');
  }
});

test('rover registry exception cannot hide another missing machine definition', () => {
  for (const message of [
    'Blueprint "new_pad_01" (New Pad) has no explicit MachineRegistry entry (will use fallback console).',
    'Blueprint "rover_pad_01_extra" (Rover Pad) has no explicit MachineRegistry entry.',
    'Some other blueprint mentions "rover_pad_01".',
  ]) {
    const report = fixture();
    report.registryAudit.findings[0].message = message;
    assert.equal(checkSimulationAudit(report).status, 'fail');
  }
});

test('known warning codes are allowed only in their original sources', () => {
  for (const sourceId of ['brownout_and_settler_power_gap', 'free_cargo_exploit_check']) {
    const report = fixture();
    const finding = report.reports.find((row) => row.id === sourceId).findings.pop();
    report.reports[0].findings.push(finding);
    assert.equal(checkSimulationAudit(report).status, 'fail');
  }
  const report = fixture();
  report.reports[0].findings.push(report.registryAudit.findings.pop());
  assert.equal(checkSimulationAudit(report).status, 'fail');
});

test('duplicating a known warning increases its budget and fails', () => {
  const report = fixture();
  report.registryAudit.findings.push({ ...report.registryAudit.findings[0] });
  assert.equal(checkSimulationAudit(report).status, 'fail');
});

test('duplicate scenario identities and malformed finding arrays fail closed', () => {
  for (const mutate of [
    (r) => r.reports.push(structuredClone(r.reports[0])),
    (r) => delete r.registryAudit,
    (r) => (r.reports[0].findings = null),
    (r) => (r.registryAudit.findings = {}),
    (r) => (r.reports[0].findings = [{ severity: 'notice' }]),
  ]) {
    const report = fixture();
    mutate(report);
    assert.equal(checkSimulationAudit(report).status, 'fail');
  }
  for (const report of [null, {}, [], { reports: [] }])
    assert.equal(checkSimulationAudit(report).status, 'fail');
});

test('additional scenarios and informational findings are inspected without hiding required coverage', () => {
  const report = fixture();
  report.reports.push({
    id: 'new_feature',
    passed: true,
    ticksRun: 1,
    durationMs: 1,
    findings: [{ code: 'feature-complete', severity: 'info', tick: 1, message: 'Completed' }],
  });
  assert.equal(checkSimulationAudit(report).status, 'pass');
  report.reports.at(-1).findings[0].severity = 'warning';
  assert.equal(checkSimulationAudit(report).status, 'fail');
});

test('CLI exits nonzero for invalid input or a new warning and zero for the known baseline', async () => {
  const folder = await mkdtemp(path.join(tmpdir(), 'terraform-sim-ratchet-test-'));
  try {
    const file = path.join(folder, 'audit.json');
    const command = new URL('../check-sim-audit.mjs', import.meta.url).pathname;
    await writeFile(file, JSON.stringify(fixture()));
    assert.equal(spawnSync(process.execPath, [command, file]).status, 0);
    const bad = fixture();
    bad.reports[0].passed = false;
    await writeFile(file, JSON.stringify(bad));
    assert.equal(spawnSync(process.execPath, [command, file]).status, 1);
    await writeFile(file, '{invalid');
    assert.equal(spawnSync(process.execPath, [command, file]).status, 2);
    assert.equal(spawnSync(process.execPath, [command, path.join(folder, 'missing')]).status, 2);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
