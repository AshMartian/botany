#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { createGoalControl } from './goal-control.mjs';
import { localURL, MAP_WIDTH, MAP_HEIGHT, MAX_TERRAIN_RADIUS } from './contract.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data =
  process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent');
let [command, ...args] = process.argv.slice(2);
if (!command || ['help', '--help', '-h'].includes(command)) {
  console.log(`Local colony agent controls (existing shared llama-swap only)
  prepare | pack [X Z [radiusTiles]] | profile [python] | doctor
  state | quests | quest open|close|track|turn-in [ID] | goal | report | checkpoint
  social | chat local|global TEXT | chat dm PLAYER_ID TEXT | emote NAME
  walk-to X Z [seconds] | press KEY | inspect BUILDING_ID
  look [DX DY] | gather [ITEM [strikes [seconds]]]
  waypoint X Z | fly-to X Z [seconds] [--acknowledge-risk]
  ship summon|watch|board|exit|land|refuel|autopilot-on|autopilot-off
  view player|atlas|overview|oblique|ship-chase|ship-orbit|ship-overhead
  name CALLSIGN
  steer OBJECTIVE | steer pause | steer resume | pause | resume
  operators list | operators bind PLAYER_ID... | operators clear
  call JSON
Runtime data: ${data}
No model hosting or weight provisioning is installed.`);
  process.exit(0);
}
if (command === 'goal' && args.length) command = 'steer';

if (['pause', 'resume'].includes(command)) {
  if (args.length) throw Error('Pause/resume do not take arguments.');
  args = [command]; command = 'steer';
}
if (command === 'operators') {
  if (process.env.TERRAFORM_AGENT_CALLER === 'agent') throw Error('Operator binding/status requires the operator.');
  const [action, ...operators] = args;
  if (action === 'list' && !operators.length) args = [JSON.stringify({ command: 'operator_status' })];
  else if (action === 'clear' && !operators.length) args = [JSON.stringify({ command: 'operator_bind', operators: [] })];
  else if (action === 'bind' && operators.length >= 1 && operators.length <= 16 && new Set(operators).size === operators.length && operators.every(id => /^[a-zA-Z0-9_-]{1,128}$/.test(id)))
    args = [JSON.stringify({ command: 'operator_bind', operators })];
  else throw Error('Use operators list|bind PLAYER_ID...|clear; binding accepts exact player IDs, never names.');
  command = 'call';
}

// Offline steering is allowed only after this private player identity was observed.
// Operator binding is deliberately excluded: it always uses a fresh controller snapshot.
async function observedGoalIdentity() {
  const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
  let observed;
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(path.join(data, 'research.sqlite'), { readOnly: true });
    try { observed = db.prepare("SELECT json_extract(value,'$.code') AS room,json_extract(value,'$.player') AS self FROM events WHERE kind='start' ORDER BY id DESC LIMIT 1").get(); }
    finally { db.close(); }
  } catch (error) {
    if (error.code !== 'ERR_SQLITE_ERROR' && error.code !== 'ENOENT') throw error;
  }
  if (!observed?.self) {
    try {
      const current = JSON.parse(await fs.readFile(path.join(data, 'current.json'), 'utf8'));
      observed = { room: current.code, self: current.identity?.id || current.player };
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  if (!observed?.self || observed.room !== config.code) throw Error('Reconnect the existing player once before offline steering; no matching observed identity.');
  return { room: observed.room, self: observed.self };
}

const commands = {
  social: () => ({ command: 'social' }),
  chat: () => ({ command: 'chat', channel: args[0], ...(args[0] === 'dm' ? { target: args[1], text: args.slice(2).join(' ') } : { text: args.slice(1).join(' ') }) }),
  emote: () => ({ command: 'emote', emote: args[0] }),
  look: () => ({ command: 'look', dx: Number(args[0] ?? 0), dy: Number(args[1] ?? 80) }),
  gather: () => ({ command: 'gather', item: args[0] ?? 'regolith', strikes: Number(args[1] ?? 3), seconds: Number(args[2] ?? 10) }),
  state: () => ({ command: 'observe' }),
  quests: () => ({ command: 'quests' }),
  quest: () => ({ command: 'quest', action: args[0], id: args[1] }),
  waypoint: () => ({ command: 'waypoint', x: Number(args[0]), z: Number(args[1]), operator: true }),
  'fly-to': () => ({
    command: 'fly_to',
    x: Number(args[0]),
    z: Number(args[1]),
    seconds: Number(args.filter((arg) => arg !== '--acknowledge-risk')[2] ?? 15),
    acknowledgeRisk: args.includes('--acknowledge-risk'),
  }),
  ship: () => ({ command: 'ship', action: args[0] }),
  view: () => ({ command: 'view', mode: args[0], operator: true }),
  name: () => ({ command: 'name', name: args.join(' '), chosenBy: 'operator', operator: true }),
  'walk-to': () => ({
    command: 'walk_to',
    x: Number(args[0]),
    z: Number(args[1]),
    seconds: Number(args[2] || 15),
  }),
  press: () => ({ command: 'act', action: 'key', key: args[0] }),
  inspect: () => ({ command: 'act', action: 'inspect', id: args[0] }),
  checkpoint: () => ({ command: 'act', action: 'checkpoint' }),
};
if (commands[command]) {
  args = [JSON.stringify(commands[command]())];
  command = 'call';
}
if (command === 'prepare' || command === 'pack') {
  await fs.mkdir(data, { recursive: true, mode: 0o700 });
  if (command === 'prepare')
    try {
      await fs.access(path.join(data, 'config.json'));
      throw Error('Agent already configured; use steer to change its goal.');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  let config = {
    game: 'http://127.0.0.1:14175/',
    code: 'EWDSSUWB',
    zone: { x: 4256, z: 3744, radius: 64 },
    modelURL: 'http://127.0.0.1:1235/v1',
    model: 'lfm3-harbor-hermes-4090',
    modelHost: 'existing-llama-swap',
    harness: 'hermes',
  };
  if (command === 'pack')
    config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
  localURL(config.game);
  localURL(config.modelURL);
  const terrain = path.join(data, 'terrain');
  await fs.mkdir(terrain, { recursive: true });
  let manifest = {};
  try {
    manifest = JSON.parse(await fs.readFile(path.join(terrain, 'manifest.json'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let minX = 22,
    maxX = 40,
    minZ = 22,
    maxZ = 37;
  if (command === 'pack' && args.length) {
    const x = Number(args[0]),
      z = Number(args[1]),
      radius = Number(args[2] ?? MAX_TERRAIN_RADIUS);
    if (
      args.length < 2 ||
      args.length > 3 ||
      ![x, z].every(Number.isFinite) ||
      x < 0 ||
      z < 0 ||
      x >= MAP_WIDTH ||
      z >= MAP_HEIGHT ||
      !Number.isInteger(radius) ||
      radius < 1 ||
      radius > 8
    )
      throw Error(
        'Use pack X Z [radiusTiles], with finite map coordinates and a radius of 1–8 tiles.'
      );
    minX = Math.floor(x / 128) - radius;
    maxX = Math.floor(x / 128) + radius;
    minZ = Math.max(0, Math.floor(z / 128) - radius);
    maxZ = Math.min(MAP_HEIGHT / 128 - 1, Math.floor(z / 128) + radius);
  }
  for (let z = minZ; z <= maxZ; z++)
    for (let x = minX; x <= maxX; x++) {
      const column = (x + MAP_WIDTH / 128) % (MAP_WIDTH / 128);
      const name = `patch_${z}_${column}.raw`,
        target = path.join(terrain, name);
      let bytes;
      try {
        bytes = await fs.readFile(target);
      } catch {}
      if (bytes?.length !== 32768) {
        const r = await fetch('https://ashmartian.com/mars/' + name, {
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw Error('Terrain setup HTTP ' + r.status);
        bytes = Buffer.from(await r.arrayBuffer());
      }
      if (bytes.length !== 32768) throw Error('Invalid source Mars tile ' + name);
      await fs.writeFile(target, bytes);
      manifest[name] = createHash('sha256').update(bytes).digest('hex');
    }
  await fs.writeFile(path.join(terrain, 'manifest.json'), JSON.stringify(manifest, null, 2));
  if (command === 'prepare') {
    const goal = {
      paused: false,
      objective:
        'Build a small paid outpost in the marked zone, then establish water, power and basic production. Start by observing your own pack. Walk east to the outpost area using normal controls. Learn the controls from visible UI. Preserve other players’ buildings and supplies. Record missing resources and unavailable automation. No fixture grants.',
      updated: new Date().toISOString(),
    };
    await fs.writeFile(path.join(data, 'config.json'), JSON.stringify(config, null, 2));
    await fs.writeFile(path.join(data, 'goal.json'), JSON.stringify(goal, null, 2));
  }
  console.log(
    JSON.stringify({
      prepared: true,
      data,
      tiles: Object.keys(manifest).length,
      code: config.code,
      zone: config.zone,
    })
  );
} else if (command === 'doctor') {
  const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
  localURL(config.modelURL);
  try {
    const response = await fetch(config.modelURL.replace(/\/$/, '') + '/models', {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw Error('Shared inference HTTP ' + response.status);
    const listing = await response.json();
    const models = (listing.data || []).map((m) => m.id);
    if (!models.includes(config.model))
      throw Error('Configured shared model alias is not advertised.');
    console.log(
      JSON.stringify({
        ready: true,
        endpoint: config.modelURL,
        model: config.model,
        modelsManagedExternally: true,
      })
    );
  } catch (error) {
    console.log(
      JSON.stringify({
        ready: false,
        endpoint: config.modelURL,
        model: config.model,
        error: String(error),
        action:
          'Restore the existing shared llama-swap service; do not start a substitute host or download models.',
      })
    );
    process.exitCode = 2;
  }
} else if (command === 'goal') {
  console.log(await fs.readFile(path.join(data, 'goal.json'), 'utf8'));
} else if (command === 'steer') {
  if (process.env.TERRAFORM_AGENT_CALLER === 'agent') throw Error('Goal steering requires the operator.');
  if (!args.length) throw Error('Give an objective, pause, or resume.');
  const identity = await observedGoalIdentity();
  const control = createGoalControl({ data: path.resolve(data), ...identity });
  const change = args[0] === 'pause' ? { paused: true } : args[0] === 'resume' ? { paused: false } : { objective: args.join(' ') };
  console.log(JSON.stringify(control.applyOperatorGoal(change, { caller: 'operator' })));
} else if (command === 'call') {
  const body = JSON.parse(args.join(' ') || '{"command":"observe"}');
  // CLI calls belong to the operator unless a harness opts into agent rules.
  const agentCaller = process.env.TERRAFORM_AGENT_CALLER === 'agent';
  body.operator = !agentCaller;
  if (body.command === 'name') body.chosenBy = agentCaller ? 'agent' : 'operator';
  const result = await new Promise((resolve, reject) => {
    const req = request(
      {
        socketPath: path.join(data, 'control.sock'),
        path: '/command',
        method: 'POST',
        headers: { 'content-type': 'application/json' },
      },
      (res) => {
        let text = '';
        res.on('data', (b) => (text += b));
        res.on('end', () => {
          try {
            const result = JSON.parse(text);
            if (res.statusCode >= 400 || result.error)
              reject(Error(result.error || 'Controller HTTP ' + res.statusCode));
            else resolve(result);
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(180000, () => req.destroy(Error('Controller request timed out.')));
    req.end(JSON.stringify(body));
  });
  console.log(JSON.stringify(result, null, 2));
} else if (command === 'report') {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path.join(data, 'research.sqlite'), { readOnly: true });
  const counts = db.prepare('SELECT kind,count(*) AS count FROM events GROUP BY kind').all();
  const issues = db
    .prepare(
      "SELECT at,run,json(value) AS evidence FROM events WHERE kind IN ('incident','page-error') ORDER BY id DESC LIMIT 20"
    )
    .all();
  console.log(JSON.stringify({ data, counts, issues }, null, 2));
  db.close();
} else if (command === 'profile') {
  // A clean Hermes home, never a clone of messaging gateways or cloud credentials.
  const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
  localURL(config.game);
  localURL(config.modelURL);
  if (config.modelHost !== 'existing-llama-swap')
    throw Error('The player profile requires the existing shared llama-swap host.');
  const profile = path.join(data, 'hermes');
  await fs.mkdir(profile, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(profile, '.no-bundled-skills'), 'Dedicated game tools only.\n');
  const python = args[0] || '/home/ash/.hermes/hermes-agent/venv/bin/python';
  const playbook = await fs.readFile(path.join(root, 'scripts/local-agent/PLAYER.md'), 'utf8');
  const skill = path.join(profile, 'skills/terraform-player');
  await fs.mkdir(skill, { recursive: true, mode: 0o700 });
  await fs.writeFile(
    path.join(skill, 'SKILL.md'),
    '---\nname: terraform-player\ndescription: Navigate and play the shared Terraform colony through bounded game MCP tools.\n---\n\n' +
      playbook
  );
  const yaml = {
    model: {
      default: config.model,
      provider: 'custom',
      base_url: config.modelURL,
      context_length: 65536,
    },
    toolsets: { cli: ['mcp-terraform'] },
    platform_toolsets: { cli: ['mcp-terraform'] },
    agent: {
      system_prompt: playbook,
      max_turns: 6,
      run_budget_seconds: 180,
      reasoning_effort: 'none',
      // This controller serializes one normal game action; omit coding/parallel scaffolding.
      parallel_tool_call_guidance: false,
      task_completion_guidance: false,
      environment_probe: false,
      coding_context: 'off',
      disabled_toolsets: [
        'terminal',
        'file',
        'browser',
        'computer_use',
        'web',
        'search',
        'vision',
        'image_gen',
        'video_gen',
        'tts',
        'cronjob',
        'memory',
        'skills',
        'session_search',
        'connections',
        'kanban',
        'code_execution',
        'delegation',
      ],
    },
    compression: { enabled: false },
    fallback_models: [],
    fallback_model: null,
    plugins: { enabled: [] },
    memory: { memory_enabled: false, user_profile_enabled: false },
    auxiliary: {
      title_generation: { enabled: false, model_upgrade_enabled: false },
      compression: { provider: 'main', model: config.model },
      vision: { provider: 'main', model: config.model },
    },
    mcp_servers: {
      terraform: {
        command: python,
        args: [path.join(root, 'scripts/local-agent/game_mcp.py')],
        env: { TERRAFORM_AGENT_DATA: data },
        sampling: { enabled: false },
        timeout: 180,
      },
    },
  };
  // JSON is valid YAML and avoids a dependency in the local setup command.
  await fs.writeFile(path.join(profile, 'config.yaml'), JSON.stringify(yaml, null, 2));
  await fs.writeFile(
    path.join(profile, '.env'),
    '# Isolated local-only QA profile. No cloud credentials.\nOPENAI_API_KEY=local-only\n'
  );
  await fs.copyFile(
    path.join(root, 'scripts/local-agent/PLAYER.md'),
    path.join(profile, 'SOUL.md')
  );
  console.log(
    JSON.stringify({
      profile,
      model: config.model,
      game: config.game,
      tools: ['mcp-terraform'],
      skill: path.join(skill, 'SKILL.md'),
      playbookHash: createHash('sha256').update(playbook).digest('hex'),
    })
  );
} else throw Error('Unknown command. Run manage.mjs --help for controls and examples.');
