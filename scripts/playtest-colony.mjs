#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runColonyScenario } from './qa/colony-session.mjs';

const options = {};
for (const arg of process.argv.slice(2)) {
  const match = /^--([\w-]+)=(.+)$/.exec(arg);
  if (arg === '--help') {
    console.log(
      'npm run qa:colony -- --scenario=scripts/qa/scenarios/colony-layout.mjs --label=my-run --variant=compact\nOptional: --port=4192 --dev-url=http://127.0.0.1:4913 --headed=true --latitude=16.875 --longitude=-106.875\nSee docs/AGENT_PLAYTESTING.md. Evidence: managed disk runs under TERRAFORM_QA_ROOT. Optional disk output override: --evidence-root=/disk/results'
    );
    process.exit(0);
  }
  if (!match) throw Error('Expected --key=value; use --help');
  options[match[1]] = match[2];
}
const scenarioFile = path.resolve(options.scenario ?? 'scripts/qa/scenarios/colony-layout.mjs');
const exported = (await import(pathToFileURL(scenarioFile).href)).default;
const scenario = typeof exported === 'function' ? await exported(options) : exported;
const report = await runColonyScenario(scenario, {
  ...options,
  scenarioFile,
  headed: options.headed === 'true',
});
if (report.result !== 'pass') process.exitCode = 1;
