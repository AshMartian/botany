#!/usr/bin/env node
// Install game controls and an optional agent harness. Inference is owned by the existing llama-swap stack.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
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
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const common = `\n[Service]\nType=simple\nWorkingDirectory=${root}\nEnvironment=TERRAFORM_AGENT_DATA=${data}\nIPAddressDeny=any\nIPAddressAllow=localhost\nNoNewPrivileges=yes\nPrivateTmp=yes\nUMask=0077\nRestart=no\nTimeoutStopSec=90\nCPUQuota=200%\nMemoryHigh=2G\nMemoryMax=3G\n`;
const defs = {
  'terraform-colony-player': `[Unit]\nDescription=Offline persistent player in shared Terraform world\n${common}Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=/dev/null\nExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/browser.mjs'))}\nRuntimeMaxSec=14400\n`,
  'terraform-colony-research': `[Unit]\nDescription=Bounded local research campaign through shared inference\nAfter=terraform-colony-player.service qwen-serial-proxy.service\nRequires=terraform-colony-player.service\n${common}ExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/run.mjs'))}\nRuntimeMaxSec=1260\n`,
};
await fs.mkdir(units, { recursive: true });
for (const [name, content] of Object.entries(defs))
  await fs.writeFile(path.join(units, name + '.service'), content);
execFileSync('systemctl', ['--user', 'daemon-reload']);
console.log(
  JSON.stringify({
    installed: Object.keys(defs),
    source: root,
    data,
    sharedInference: config.modelURL,
    model: config.model,
    modelHostingProvisioned: false,
  })
);
