#!/usr/bin/env node
// Install game controls and an optional agent harness. Inference is owned by the existing llama-swap stack.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir, hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { localURL } from './contract.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data =
  process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent');
const config = JSON.parse(await fs.readFile(path.join(data, 'config.json'), 'utf8'));
localURL(config.game);
localURL(config.modelURL);
if (config.modelHost !== 'existing-llama-swap')
  throw Error(
    'Configure the existing shared llama-swap host. This installer never provisions model hosting.'
  );
const units = path.join(homedir(), '.config/systemd/user');
const scratch = hostname().split('.')[0].toLowerCase() === 'ashbox'
  ? '/mnt/TeeBee/agent-sandboxes/terraform-local-player/tmp'
  : path.join(data, 'runtime/tmp');
await fs.mkdir(scratch, { recursive: true, mode: 0o700 });
let at = path.parse(scratch).root;
for (const part of scratch.slice(at.length).split(path.sep).filter(Boolean)) {
  at = path.join(at, part);
  if ((await fs.lstat(at)).isSymbolicLink()) throw Error('Player scratch path cannot contain symlinks.');
}
const scratchInfo = await fs.lstat(scratch);
const scratchFs = await fs.statfs(scratch);
if (!scratchInfo.isDirectory() || scratchInfo.uid !== process.getuid() || (scratchInfo.mode & 0o077) ||
    [0x01021994, 0x858458f6].includes(Number(scratchFs.type) >>> 0))
  throw Error('Player scratch must be a private owned disk directory.');
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const common = `\n[Service]\nType=simple\nWorkingDirectory=${root}\nEnvironment=TERRAFORM_AGENT_DATA=${data}\nIPAddressDeny=any\nIPAddressAllow=localhost\nNoNewPrivileges=yes\nPrivateTmp=yes\nUMask=0077\nRestart=no\nTimeoutStopSec=90\nTimeoutStopFailureMode=kill\nLimitCORE=0\nCPUQuota=200%\nMemoryHigh=2G\nMemoryMax=3G\n`;
const defs = {
  'terraform-colony-player': `[Unit]\nDescription=Offline persistent player in shared Terraform world\n${common}Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null\nExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/browser.mjs'))}\nRuntimeMaxSec=14400\n`,
  'terraform-colony-research': `[Unit]\nDescription=Bounded local research campaign through shared inference\nAfter=terraform-colony-player.service qwen-serial-proxy.service\nRequires=terraform-colony-player.service\n${common}ExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/run.mjs'))}\nRuntimeMaxSec=1260\n`,
};
// Keep model batches bounded. This opt-in timer only schedules the same worker
// after local health, ownership, progress and operator-goal checks succeed.
defs['terraform-colony-campaign'] = `[Unit]\nDescription=Check local colony campaign readiness\n\n[Service]\nType=oneshot\nWorkingDirectory=${root}\nEnvironment=TERRAFORM_AGENT_DATA=${data}\nIPAddressDeny=any\nIPAddressAllow=localhost\nNoNewPrivileges=yes\nPrivateTmp=yes\nUMask=0077\nCPUQuota=25%\nMemoryMax=192M\nMemorySwapMax=0\nTimeoutStartSec=45\nExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/campaign.mjs'))} tick\n`;
await fs.mkdir(units, { recursive: true });
for (const [name, content] of Object.entries(defs))
  await fs.writeFile(path.join(units, name + '.service'), content);
for (const name of ['terraform-colony-player', 'terraform-colony-research']) {
  const dropins = path.join(units, name + '.service.d');
  await fs.mkdir(dropins, { recursive: true });
  await fs.writeFile(path.join(dropins, '50-local-player-disk-scratch.conf'),
    `[Service]\nEnvironment=TMPDIR=${scratch}\nEnvironment=TMP=${scratch}\nEnvironment=TEMP=${scratch}\nMemorySwapMax=256M\n`);
}
await fs.writeFile(path.join(units, 'terraform-colony-campaign.timer'),
  '[Unit]\nDescription=Resume useful local colony research batches\n\n[Timer]\nOnActiveSec=5s\nOnUnitInactiveSec=60s\nAccuracySec=5s\nUnit=terraform-colony-campaign.service\n\n[Install]\nWantedBy=timers.target\n');
execFileSync('systemctl', ['--user', 'daemon-reload']);
console.log(
  JSON.stringify({
    installed: Object.keys(defs),
    source: root,
    data,
    sharedInference: config.modelURL,
    model: config.model,
    modelHostingProvisioned: false,
    scratch,
    campaignTimerInstalled: true,
    campaignTimerEnabled: false,
  })
);
