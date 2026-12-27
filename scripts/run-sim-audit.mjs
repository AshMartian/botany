#!/usr/bin/env node
/**
 * Headless Colony Simulation & Invariant Audit CLI
 *
 * Uses Vite's SSR loader and in-memory IndexedDB for acknowledged writes to import
 * live game registries, Pinia stores, and scenarios from src/simulation/.
 *
 * Usage:
 *   npm run sim:audit
 *   npm run sim:audit -- --only=bootstrap_to_first_settler,free_cargo_exploit_check
 *   npm run sim:audit -- --fail-on-warnings
 */
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT_DIR = process.cwd();
const OUT_DIR = path.join(ROOT_DIR, 'test-results');

function parseArgs(argv) {
  let only = null;
  let failOnWarnings = false;
  for (const arg of argv) {
    if (arg === '--fail-on-warnings') {
      failOnWarnings = true;
    } else if (arg.startsWith('--only=')) {
      only = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
    }
  }
  return { only, failOnWarnings };
}

function formatMarkdown({ registryAudit, reports, passed }) {
  const lines = [
    '# Colony Simulation Audit Report',
    '',
    `- **Status**: ${passed ? 'PASS (0 hard errors)' : 'FAIL'}`,
    `- **Live Registries**: ${registryAudit.blueprintCount} blueprints · ${registryAudit.recipeCount} recipes · ${registryAudit.machineCount} machines`,
    `- **Scenarios Run**: ${reports.length}`,
    '',
    '## Scenarios',
    '',
    '| Scenario | Status | Ticks | Time (ms) | Power (kW) | Stored H2O | Food | Settlers | Findings |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|',
  ];

  for (const r of reports) {
    const status = r.passed ? 'PASS' : 'FAIL';
    const power = `${r.final.generationKw}/${r.final.demandKw}`;
    lines.push(
      `| \`${r.id}\` | ${status} | ${r.ticksRun} | ${r.durationMs} | ${power} | ${r.final.totalStoredWater} L | ${r.final.food} | ${r.final.settlers}/${r.final.settlerCapacity} | ${r.findings.length} |`
    );
  }

  const allFindings = [
    ...registryAudit.findings.map((f) => ({ source: 'registry', ...f })),
    ...reports.flatMap((r) => r.findings.map((f) => ({ source: r.id, ...f }))),
  ];

  lines.push('', '## Findings & Exploits', '');
  if (allFindings.length === 0) {
    lines.push('No invariant errors, balance warnings, or exploits detected.');
  } else {
    for (const f of allFindings) {
      lines.push(
        `- **[${f.severity.toUpperCase()}]** \`${f.source}\` (t=${f.tick}) — \`${f.code}\`: ${f.message}`
      );
    }
  }

  return lines.join('\n') + '\n';
}

async function main() {
  const { only, failOnWarnings } = parseArgs(process.argv.slice(2));

  // Minimal global shims for headless Node execution
  if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
      },
    });
  }

  const server = await createServer({
    root: ROOT_DIR,
    logLevel: 'error',
    server: { middlewareMode: true },
    ssr: {
      // Bundle workspace aliases and CJS deps cleanly through Vite SSR
      noExternal: [/^@\//, 'lodash'],
    },
  });

  try {
    const simMod = await server.ssrLoadModule('/src/simulation/index.ts');
    const selected = only
      ? simMod.BASELINE_SCENARIOS.filter((s) => only.has(s.id))
      : simMod.BASELINE_SCENARIOS;

    if (selected.length === 0) {
      console.error('No matching scenarios found.');
      process.exit(1);
    }

    const result = await simMod.runAllScenarios(selected);
    const md = formatMarkdown(result);

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUT_DIR, 'sim-audit.json'), JSON.stringify(result, null, 2));
    fs.writeFileSync(path.join(OUT_DIR, 'sim-audit.md'), md);

    console.log(md);
    console.log(`Saved reports to test-results/sim-audit.json and test-results/sim-audit.md`);

    const warningCount =
      result.registryAudit.findings.filter((f) => f.severity === 'warning').length +
      result.reports.reduce(
        (sum, r) => sum + r.findings.filter((f) => f.severity === 'warning').length,
        0
      );

    if (!result.passed || (failOnWarnings && warningCount > 0)) {
      process.exit(1);
    }
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error('Simulation audit failed:', err);
  process.exit(1);
});
