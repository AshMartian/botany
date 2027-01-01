import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { MAP_WIDTH, MAP_HEIGHT } from './contract.mjs';
const cli = fileURLToPath(new URL('manage.mjs', import.meta.url));
async function fixture(t) {
  const data = await mkdtemp(path.join(process.env.TERRAFORM_QA_TEST_ROOT || '/mnt/TeeBee/agent-sandboxes', 'terraform-cli-'));
  t.after(() => rm(data, { recursive: true, force: true }));
  return data;
}
function invoke(data, args, extra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      env: { ...process.env, TERRAFORM_AGENT_DATA: data, ...extra },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (x) => {
      stdout += x;
    });
    child.stderr.on('data', (x) => {
      stderr += x;
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}
test('CLI attributes operator and agent calls distinctly and reports controller failures', async (t) => {
  const data = await fixture(t),
    bodies = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    bodies.push(body);
    res.setHeader('content-type', 'application/json');
    if (body.command === 'ship') {
      res.writeHead(400);
      res.end('{"error":"No fuel"}');
    } else res.end(JSON.stringify({ accepted: body }));
  });
  await new Promise((resolve) => server.listen(path.join(data, 'control.sock'), resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  for (const args of [
    ['walk-to', '4256', '3744', '2'],
    ['inspect', 'site-id'],
    ['checkpoint'],
    ['look', '0', '80'],
    ['gather', 'regolith', '3', '10'],
    ['name', 'Chosen operator'],
  ]) {
    const r = await invoke(data, args);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(bodies.at(-1).operator, true);
  }
  assert.equal(bodies.at(-1).chosenBy, 'operator');
  const look = bodies.find((b) => b.command === 'look'), gather = bodies.find((b) => b.command === 'gather');
  assert.deepEqual({ dx: look.dx, dy: look.dy }, { dx: 0, dy: 80 });
  assert.deepEqual({ item: gather.item, strikes: gather.strikes, seconds: gather.seconds }, { item: 'regolith', strikes: 3, seconds: 10 });
  let r = await invoke(data, ['name', 'Chosen agent'], { TERRAFORM_AGENT_CALLER: 'agent' });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(bodies.at(-1).operator, false);
  assert.equal(bodies.at(-1).chosenBy, 'agent');
  r = await invoke(data, ['fly-to', '4256', '3744', '--acknowledge-risk']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(bodies.at(-1).seconds, 15);
  assert.equal(bodies.at(-1).acknowledgeRisk, true);
  r = await invoke(data, ['call', '{"command":"view","mode":"atlas","operator":true}'], {
    TERRAFORM_AGENT_CALLER: 'agent',
  });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(bodies.at(-1).operator, false);
  r = await invoke(data, ['ship', 'refuel']);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /No fuel/);
});
test('terrain preparation rejects both map boundaries before fetching or changing config', async (t) => {
  const data = await fixture(t);
  const config = { game: 'http://127.0.0.1:14175/', modelURL: 'http://127.0.0.1:1235/v1' };
  await writeFile(path.join(data, 'config.json'), JSON.stringify(config));
  for (const args of [
    [String(MAP_WIDTH), '3744'],
    ['4256', String(MAP_HEIGHT)],
    ['NaN', '3744'],
    ['4256', '3744', '0'],
  ]) {
    const r = await invoke(data, ['pack', ...args]);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /finite map coordinates/);
  }
  assert.deepEqual(JSON.parse(await readFile(path.join(data, 'config.json'), 'utf8')), config);
});

test('operator input cannot keep an idle model campaign alive', async (t) => {
  const { DatabaseSync } = await import('node:sqlite');
  const data = await fixture(t);
  const db = new DatabaseSync(path.join(data, 'research.sqlite'));
  db.exec('CREATE TABLE events(id INTEGER PRIMARY KEY, at TEXT, run TEXT, kind TEXT, value TEXT)');
  db.close();
  const model = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end('{"data":[{"id":"test-local"}]}');
  });
  await new Promise((resolve) => model.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => model.close(resolve)));
  const controller = createServer(async (req, res) => {
    for await (const ignored of req) void ignored;
    res.end('{}');
  });
  await new Promise((resolve) => controller.listen(path.join(data, 'control.sock'), resolve));
  t.after(() => new Promise((resolve) => controller.close(resolve)));
  await writeFile(
    path.join(data, 'config.json'),
    JSON.stringify({
      modelHost: 'existing-llama-swap',
      modelURL: `http://127.0.0.1:${model.address().port}/v1`,
      model: 'test-local',
    })
  );
  await writeFile(
    path.join(data, 'goal.json'),
    JSON.stringify({ paused: false, objective: 'Read current quest' })
  );
  const fake = path.join(data, 'hermes-stub.mjs');
  await writeFile(
    fake,
    `#!${process.execPath}\nimport{DatabaseSync}from'node:sqlite';import path from'node:path';const db=new DatabaseSync(path.join(process.env.TERRAFORM_AGENT_DATA,'research.sqlite'));db.prepare('INSERT INTO events(at,run,kind,value) VALUES(?,?,?,?)').run('now','operator','action',JSON.stringify({source:'operator'}));db.close();`,
    { mode: 0o700 }
  );
  const entry = fileURLToPath(new URL('run.mjs', import.meta.url));
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        TERRAFORM_AGENT_DATA: data,
        TERRAFORM_AGENT_EPISODES: '4',
        TERRAFORM_HERMES_BIN: fake,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (x) => {
      stderr += x;
    });
    child.stdout.resume();
    const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
    child.once('error', reject);
    child.once('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
  assert.equal(result.code, 0, result.stderr);
  const saved = new DatabaseSync(path.join(data, 'research.sqlite'));
  const turns = saved
    .prepare("SELECT value FROM events WHERE kind='model-turn'")
    .all()
    .map((x) => JSON.parse(x.value));
  const issues = saved
    .prepare("SELECT value FROM events WHERE kind='incident'")
    .all()
    .map((x) => JSON.parse(x.value));
  saved.close();
  assert.equal(turns.length, 3);
  assert.ok(turns.every((x) => x.actions === 0));
  assert.equal(issues[0].observed.idleTurns, 3);
});

test('profile persists one game curriculum and keeps inference and tools local', async (t) => {
  const data = await fixture(t);
  await writeFile(
    path.join(data, 'config.json'),
    JSON.stringify({
      game: 'http://127.0.0.1:14175/',
      modelURL: 'http://127.0.0.1:1235/v1',
      model: 'test-local',
      modelHost: 'existing-llama-swap',
    })
  );
  const r = await invoke(data, ['profile']);
  assert.equal(r.code, 0, r.stderr);
  const result = JSON.parse(r.stdout),
    config = JSON.parse(await readFile(path.join(data, 'hermes/config.yaml'), 'utf8'));
  const skill = await readFile(result.skill, 'utf8');
  assert.ok(skill.endsWith(config.agent.system_prompt));
  assert.match(skill, /name: terraform-player/);
  assert.equal(config.model.context_length, 65536);
  assert.equal(config.model.base_url, 'http://127.0.0.1:1235/v1');
  assert.deepEqual(config.toolsets.cli, ['mcp-terraform']);
  assert.deepEqual(config.fallback_models, []);
  assert.equal(config.mcp_servers.terraform.sampling.enabled, false);
  assert.ok(config.agent.disabled_toolsets.includes('terminal'));
  assert.equal(config.agent.parallel_tool_call_guidance, false);
  assert.equal(config.agent.task_completion_guidance, false);
  assert.equal(config.agent.environment_probe, false);
  assert.equal(config.agent.coding_context, 'off');
  assert.equal(config.parallel_tool_call_guidance, undefined, 'Hermes reads these settings inside agent');
  assert.equal(result.playbookHash.length, 64);
});


test('operator CLI list/bind/clear uses controller snapshots and denies agent callers', async t => {
  const data = await fixture(t), bodies = [];
  const server = createServer(async (req,res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    const body = JSON.parse(text); bodies.push(body);
    res.setHeader('content-type','application/json'); res.end(JSON.stringify({operatorControl:{accepted:body.command}}));
  });
  await new Promise(resolve => server.listen(path.join(data,'control.sock'),resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  for (const args of [['operators','list'],['operators','bind','crew_human'],['operators','clear']]) {
    const result = await invoke(data,args); assert.equal(result.code,0,result.stderr); assert.equal(bodies.at(-1).operator,true);
  }
  assert.deepEqual(bodies.map(body=>body.command),['operator_status','operator_bind','operator_bind']);
  assert.deepEqual(bodies[1].operators,['crew_human']); assert.deepEqual(bodies[2].operators,[]);
  assert.ok(bodies.every(body=>!body.snapshot && !body.room && !body.self));
  for (const args of [['operators','bind','crew_human'],['operators','list'],['steer','resume'],['pause'],['resume']]) {
    const before=bodies.length, result=await invoke(data,args,{TERRAFORM_AGENT_CALLER:'agent'});
    assert.notEqual(result.code,0); assert.match(result.stderr,/operator/i); assert.equal(bodies.length,before);
  }
  const invalid=await invoke(data,['operators','bind','Human Name']); assert.notEqual(invalid.code,0); assert.match(invalid.stderr,/player IDs/);
});

test('offline operator steering uses observed identity and shared atomic goal control', async t => {
  const data=await fixture(t);
  await writeFile(path.join(data,'config.json'),JSON.stringify({code:'EWDSSUWB'}));
  await writeFile(path.join(data,'goal.json'),JSON.stringify({objective:'Original',paused:true,extra:'retained'}));
  let result=await invoke(data,['steer','New target']); assert.notEqual(result.code,0); assert.match(result.stderr,/observed identity/);
  await writeFile(path.join(data,'current.json'),JSON.stringify({code:'EWDSSUWB',identity:{id:'crew_agent'}}));
  result=await invoke(data,['steer','New target']); assert.equal(result.code,0,result.stderr);
  const changed=JSON.parse(result.stdout); assert.equal(changed.objective,'New target'); assert.equal(changed.paused,true); assert.equal(changed.extra,'retained'); assert.equal(changed.controlSource.kind,'operator-cli');
  result=await invoke(data,['resume']); assert.equal(result.code,0,result.stderr); assert.equal(JSON.parse(result.stdout).paused,false);
  result=await invoke(data,['goal','pause']); assert.equal(result.code,0,result.stderr); assert.equal(JSON.parse(result.stdout).paused,true);
});

test('offline steering accepts prior authenticated ledger identity but refuses another room', async t => {
  const {DatabaseSync}=await import('node:sqlite'); const data=await fixture(t);
  const db=new DatabaseSync(path.join(data,'research.sqlite')); db.exec('CREATE TABLE events(id INTEGER PRIMARY KEY,kind TEXT,value TEXT)');
  db.prepare('INSERT INTO events(kind,value)VALUES(?,?)').run('start',JSON.stringify({code:'EWDSSUWB',player:'crew_agent'})); db.close();
  await writeFile(path.join(data,'config.json'),JSON.stringify({code:'EWDSSUWB'}));
  await writeFile(path.join(data,'goal.json'),JSON.stringify({objective:'Original',paused:false}));
  let result=await invoke(data,['steer','pause']); assert.equal(result.code,0,result.stderr);
  await writeFile(path.join(data,'config.json'),JSON.stringify({code:'OTHER'}));
  result=await invoke(data,['steer','resume']); assert.notEqual(result.code,0); assert.match(result.stderr,/observed identity/);
  assert.equal(JSON.parse(await readFile(path.join(data,'goal.json'),'utf8')).paused,true);
});
