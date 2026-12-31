#!/usr/bin/env node
// Install this QA owner's services. Does not alter existing Hermes or model gateways.
import fs from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const data =
  process.env.TERRAFORM_AGENT_DATA || path.join(homedir(), '.local/share/terraform-colony-agent');
const units = path.join(homedir(), '.config/systemd/user');
const llama =
  process.env.TERRAFORM_LLAMA_BIN || '/mnt/sammy/llama-memory-b12387/llama-b12387/llama-server';
const model =
  process.env.TERRAFORM_LFM_MODEL ||
  '/mnt/sammy/models/memory-benchmark-20261114/LFM3-1.7B-Q4_K_M.gguf';
await fs.access(path.join(data, 'config.json'));
await fs.access(model);
await fs.access(llama);
// Compatible libraries are copied into runtime/lib during host preparation.
const libs = path.join(data, 'runtime/lib');
await fs.access(path.join(libs, 'libcudart.so.12'));
const devices = execFileSync(llama, ['--list-devices'], {
  env: { ...process.env, LD_LIBRARY_PATH: libs },
  encoding: 'utf8',
});
if (!devices.includes('NVIDIA GeForce RTX 4090'))
  throw Error('No verified 4090 CUDA backend; refusing silent CPU fallback.');
const q = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
const common = `\n[Service]\nType=simple\nWorkingDirectory=${root}\nEnvironment=TERRAFORM_AGENT_DATA=${data}\nIPAddressDeny=any\nIPAddressAllow=localhost\nNoNewPrivileges=yes\nPrivateTmp=yes\nUMask=0077\nRestart=no\nTimeoutStopSec=90\n`;
const defs = {
  'terraform-colony-hermes': `[Unit]\nDescription=Private offline Hermes runtime for colony research\nAfter=terraform-colony-inference.service terraform-colony-player.service\nRequires=terraform-colony-inference.service terraform-colony-player.service\n${common}Environment=HERMES_HOME=${path.join(data, 'hermes')}\nEnvironment=OPENAI_API_KEY=local-only\nExecStart=${q(path.join(homedir(), '.local/bin/hermes'))} gateway run\nRuntimeMaxSec=14400\n`,
  'terraform-colony-inference': `[Unit]\nDescription=Private local LFM3 inference for colony research\n${common}Environment=LD_LIBRARY_PATH=${libs}\nExecStart=${[llama, '--model', model, '--alias', 'terraform-lfm3', '--host', '127.0.0.1', '--port', '18881', '--ctx-size', '65536', '--parallel', '1', '--threads', '4', '--device', 'CUDA0', '--n-gpu-layers', '99', '--jinja', '--reasoning', 'off', '--reasoning-budget', '0'].map(q).join(' ')}\nMemoryMax=6G\nRuntimeMaxSec=14400\n`,
  'terraform-colony-player': `[Unit]\nDescription=Offline persistent player in shared Terraform world\n${common}ExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/browser.mjs'))}\nRuntimeMaxSec=14400\n`,
  'terraform-colony-research': `[Unit]\nDescription=Bounded offline Hermes colony research campaign\nAfter=terraform-colony-inference.service terraform-colony-player.service terraform-colony-hermes.service\nRequires=terraform-colony-inference.service terraform-colony-player.service terraform-colony-hermes.service\n${common}ExecStart=/usr/bin/node ${q(path.join(root, 'scripts/local-agent/run.mjs'))}\nRuntimeMaxSec=1260\n`,
};
await fs.mkdir(units, { recursive: true });
for (const [name, content] of Object.entries(defs))
  await fs.writeFile(path.join(units, name + '.service'), content);
execFileSync('systemctl', ['--user', 'daemon-reload']);
console.log(JSON.stringify({ installed: Object.keys(defs), source: root, data, devices }));
