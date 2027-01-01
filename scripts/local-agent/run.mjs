#!/usr/bin/env node
// Bounded local Hermes turns; game identity and research persist between turns.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { localURL } from './contract.mjs';
import { factualCursor, turnOutcome } from './turn-summary.mjs';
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
async function observe() {
  return new Promise((resolve, reject) => {
    const req = request({ socketPath: path.join(data, 'control.sock'), path: '/command', method: 'POST' }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; if (text.length > 1024 * 1024) req.destroy(Error('Observation too large.')); });
      res.on('end', () => { try { if (res.statusCode !== 200) throw Error('Player not ready.'); resolve(JSON.parse(text)); } catch (error) { reject(error); } });
    });
    const timer = setTimeout(() => req.destroy(Error('Controller readiness timed out.')), 5000);
    req.on('close', () => clearTimeout(timer)); req.on('error', reject);
    req.end('{"command":"observe"}');
  });
}
let available = false;
while (Date.now() < readyDeadline) {
  available = await observe().then(() => true, () => false);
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
  if (key.startsWith('HERMES_') || /(?:OPENROUTER|ANTHROPIC|GEMINI|GOOGLE|NOUS|OPENAI_CODEX|CODEX)_.*(?:KEY|TOKEN)/.test(key))
    delete env[key];
env.HERMES_HOME = path.join(data, 'hermes');
let child;
let stopping = false, interruptedTurn = false;
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    stopping = true;
    if (child && child.exitCode === null && child.signalCode === null) interruptedTurn = child.kill('SIGTERM');
    process.exitCode = 0;
  });
for (let episode = 1; !stopping && episode <= episodes && Date.now() < deadline; episode++) {
  const goal = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
  if (goal.paused) break;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const prompt = path.join(data, 'turns', stamp + '.txt');
  const before = await observe();
  const usageFile = path.join(data, 'turns', stamp + '-usage.json');
  await fs.writeFile(
    prompt,
    'Use colony_observe first. Follow the operator objective. Perform ONE useful normal player action, observe its result, then briefly report the measured progress. A walk that reduces distance but reaches its time budget is useful progress; continue on the next turn. If truly obstructed or missing a prerequisite after recovery, record the observed constraint with colony_report instead of repeating. Do not claim a building exists without seeing it in owned structures. Current objective: ' +
      goal.objective + '\nLatest measured continuation (facts only; observe again for clickable refs): ' + JSON.stringify(factualCursor(before))
  );
  const output = await fs.open(path.join(data, 'turns', stamp + '.log'), 'wx', 0o600);
  const started = Date.now();
  const beforeActions = count('action'),
    beforeIssues = count('incident');
  interruptedTurn = false;
  child = spawn(
    process.env.TERRAFORM_HERMES_BIN || path.join(homedir(), '.local/bin/hermes'),
    [
      '--oneshot',
      await fs.readFile(prompt, 'utf8'),
      '--usage-file',
      usageFile,
      '--provider',
      'custom',
      '--model',
      config.model,
      '--toolsets',
      'mcp-terraform',
      '--ignore-rules',
    ],
    { cwd: data, env, stdio: ['ignore', output.fd, output.fd] }
  );
  const turnChild = child;
  const timer = setTimeout(
    () => turnChild.kill('SIGTERM'),
    Math.min(210000, Math.max(1000, deadline - Date.now()))
  );
  let checkingPause = false, operatorPaused = false, exited = false;
  turnChild.once('exit', () => { exited = true; });
  const pauseWatch = setInterval(async () => {
    if (checkingPause) return;
    checkingPause = true;
    try {
      const current = JSON.parse(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
      if (current.paused === true && !exited && turnChild.kill('SIGTERM')) operatorPaused = true;
    } catch { /* A damaged private goal is not an instruction; the bounded timer still applies. */ }
    finally { checkingPause = false; }
  }, 1000);
  let code;
  try {
    code = await new Promise((resolve, reject) => {
      turnChild.once('exit', resolve);
      turnChild.once('error', reject);
    });
  } finally {
    clearTimeout(timer); clearInterval(pauseWatch); child = null;
    await output.close();
  }
  const actions = count('action') - beforeActions,
    incidents = count('incident') - beforeIssues;
  const after = await observe().catch(() => null);
  let usage;
  try { usage = JSON.parse(await fs.readFile(usageFile, 'utf8')); } catch {}
  const outcome = turnOutcome({ code, usage, actions, incidents, before, after, interrupted: interruptedTurn, operatorPaused });
  idleTurns = outcome.intentional ? 0 : actions === 0 && incidents === 0 ? idleTurns + 1 : 0;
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
      ...outcome,
      usage: usage && { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, apiCalls: usage.api_calls, exitReason: usage.turn_exit_reason },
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
        ...outcome,
      },
      null,
      2
    )
  );
  if (outcome.intentional) break;
  if (!outcome.continuable || idleTurns >= 3 || incidents > 0) {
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
