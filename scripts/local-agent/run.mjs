#!/usr/bin/env node
// Bounded local Hermes turns; game identity and research persist between turns.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { localURL } from './contract.mjs';
const data =
  process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent');
const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
localURL(config.modelURL);
if (config.modelHost !== 'existing-llama-swap')
  throw Error('Only the configured shared llama-swap host is accepted.');
const modelHealth = await fetch(config.modelURL.replace(/\/$/, '') + '/models', {
  signal: AbortSignal.timeout(5000),
}).catch((cause) => {
  throw Error(
    'Shared llama-swap is unreachable; restore the existing host before starting research.',
    { cause }
  );
});
if (!modelHealth.ok)
  throw Error('Shared llama-swap is unavailable; no substitute model server will be started.');
const sharedModels = await modelHealth.json();
if (!(sharedModels.data || []).some((m) => m.id === config.model))
  throw Error('Configured shared model alias is unavailable.');
const episodes = Number(process.env.TERRAFORM_AGENT_EPISODES || 12);
if (!Number.isInteger(episodes) || episodes < 1 || episodes > 48)
  throw Error('Episode limit must be 1–48.');
const deadline = Date.now() + 20 * 60 * 1000;
const readyDeadline = Date.now() + 180000;
let available = false;
while (Date.now() < readyDeadline) {
  available = await new Promise((resolve) => {
    const req = request(
      { socketPath: path.join(data, 'control.sock'), path: '/command', method: 'POST' },
      (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode === 200));
      }
    );
    req.on('error', () => resolve(false));
    req.end('{"command":"observe"}');
  });
  if (available) break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
if (!available) throw Error('The persistent game controller is not ready; campaign not started.');
const db = new DatabaseSync(path.join(data, 'research.sqlite'));
const count = (kind) =>
  db
    .prepare(
      "SELECT count(*) AS n FROM events WHERE kind=? AND (? != 'action' OR COALESCE(json_extract(value,'$.source'),'agent') != 'operator')"
    )
    .get(kind, kind).n;
let idleTurns = 0;
await fs.mkdir(path.join(data, 'turns'), { recursive: true });
const env = {
  ...process.env,
  HERMES_HOME: path.join(data, 'hermes'),
  OPENAI_API_KEY: 'local-only',
  OPENAI_BASE_URL: config.modelURL,
};
for (const key of Object.keys(env))
  if (/(?:OPENROUTER|ANTHROPIC|GEMINI|GOOGLE|NOUS|OPENAI_CODEX|CODEX)_.*(?:KEY|TOKEN)/.test(key))
    delete env[key];
let child;
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    stopping = true;
    child?.kill('SIGTERM');
    process.exitCode = 0;
  });
for (let episode = 1; !stopping && episode <= episodes && Date.now() < deadline; episode++) {
  const goal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
  if (goal.paused) break;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const prompt = path.join(data, 'turns', stamp + '.txt');
  await fs.writeFile(
    prompt,
    'Use colony_observe first. Follow the operator objective. Perform ONE useful normal player action, observe its result, then briefly report the measured progress. A walk that reduces distance but reaches its time budget is useful progress; continue on the next turn. If truly obstructed or missing a prerequisite after recovery, record the observed constraint with colony_report instead of repeating. Do not claim a building exists without seeing it in owned structures. Current objective: ' +
      goal.objective
  );
  const output = await fs.open(path.join(data, 'turns', stamp + '.log'), 'wx', 0o600);
  const started = Date.now();
  const beforeActions = count('action'),
    beforeIssues = count('incident');
  child = spawn(
    process.env.TERRAFORM_HERMES_BIN || path.join(homedir(), '.local/bin/hermes'),
    [
      'chat',
      '--oneshot',
      '--query-file',
      prompt,
      '--provider',
      'custom',
      '--base-url',
      config.modelURL,
      '--model',
      config.model,
      '--toolsets',
      'mcp-terraform',
      '--max-turns',
      '6',
      '--run-budget',
      '180',
      '--ignore-rules',
      '-Q',
    ],
    { cwd: data, env, stdio: ['ignore', output.fd, output.fd] }
  );
  const timer = setTimeout(
    () => child.kill('SIGTERM'),
    Math.min(210000, Math.max(1000, deadline - Date.now()))
  );
  const code = await new Promise((resolve, reject) => {
    child.once('exit', resolve);
    child.once('error', reject);
  });
  clearTimeout(timer);
  await output.close();
  const actions = count('action') - beforeActions,
    incidents = count('incident') - beforeIssues;
  idleTurns = actions === 0 && incidents === 0 ? idleTurns + 1 : 0;
  db.prepare('INSERT INTO events(at,run,kind,value) VALUES(?,?,?,?)').run(
    new Date().toISOString(),
    stamp,
    'model-turn',
    JSON.stringify({
      model: config.model,
      elapsedMs: Date.now() - started,
      code,
      actions,
      incidents,
    })
  );
  await fs.writeFile(
    path.join(data, 'worker.json'),
    JSON.stringify(
      {
        episode,
        code,
        elapsedMs: Date.now() - started,
        finished: new Date().toISOString(),
        log: stamp + '.log',
        model: config.model,
      },
      null,
      2
    )
  );
  if (code !== 0 || idleTurns >= 3 || incidents > 0) {
    db.prepare('INSERT INTO events(at,run,kind,value) VALUES(?,?,?,?)').run(
      new Date().toISOString(),
      stamp,
      'incident',
      JSON.stringify({
        category: 'local-review-needed',
        observed: { code, idleTurns, incidents },
        hypothesis: null,
        cloudEscalation: false,
      })
    );
    break;
  }
}
db.close();
