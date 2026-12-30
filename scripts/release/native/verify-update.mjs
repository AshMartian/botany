#!/usr/bin/env node
// Isolated updater integration test. Live mode uses the probe's production HTTPS endpoint.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [
  probeArg,
  releaseArg,
  signatureArg,
  driver = 'tauri-driver',
  outputArg = 'benchmark-results/native-update',
  mode = 'loopback',
] = process.argv.slice(2);
assert(
  probeArg && releaseArg && signatureArg,
  'Usage: verify-update.mjs PROBE_APPIMAGE RELEASE_APPIMAGE SIGNATURE [TAURI_DRIVER] [OUTPUT] [loopback|live]'
);
assert(['loopback', 'live'].includes(mode), 'Choose loopback or live verification');
const architecture = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
assert(architecture, 'Updater verification requires x86_64 or ARM64 Linux');
const output = path.resolve(outputArg);
await mkdir(output, { recursive: true });
const profile = await mkdtemp(path.join(tmpdir(), 'terraform-update-profile-'));
const installed = path.join(profile, 'TerraformTogether.AppImage');
await copyFile(probeArg, installed);
await chmod(installed, 0o755);
const wrapper = path.join(profile, 'launch');
await writeFile(
  wrapper,
  `#!/bin/sh\nexec '${installed.replaceAll("'", "'\\''")}' --appimage-extract-and-run\n`,
  { mode: 0o755 }
);
const release = await readFile(releaseArg);
const signature = (await readFile(signatureArg, 'utf8')).trim();
const signatureLines = Buffer.from(signature, 'base64').toString('utf8').split('\n');
const invalidBytes = Buffer.from(signatureLines[1], 'base64');
assert(invalidBytes.length > 12, 'Expected a complete Minisign signature');
invalidBytes[12] ^= 1;
signatureLines[1] = invalidBytes.toString('base64');
const invalidSignature = Buffer.from(signatureLines.join('\n')).toString('base64');
const digest = (b) => createHash('sha256').update(b).digest('hex');
const before = digest(await readFile(installed));
let corrupt = true;
const server =
  mode === 'loopback'
    ? createServer((req, res) => {
        if (req.url === '/latest.json')
          res.setHeader('Content-Type', 'application/json').end(
            JSON.stringify({
              version: '0.0.2',
              platforms: {
                [`linux-${architecture}`]: {
                  signature: corrupt ? invalidSignature : signature,
                  url: 'http://127.0.0.1:4973/release.AppImage',
                },
              },
            })
          );
        else if (req.url === '/release.AppImage') res.end(release);
        else res.writeHead(404).end();
      })
    : undefined;
if (server)
  await new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(4973, '127.0.0.1', resolve);
  });
const env = { ...process.env };
try {
  for (const line of execFileSync('systemctl', ['--user', 'show-environment'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).split('\n')) {
    const match = /^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS)=(.*)$/.exec(line);
    if (match) env[match[1]] = match[2];
  }
} catch {
  // Containers and desktops without a systemd user session can supply DISPLAY.
}
assert(env.DISPLAY, 'Supply a graphical DISPLAY for native updater verification');
Object.assign(env, {
  APPIMAGELAUNCHER_DISABLE: '1',
  GDK_BACKEND: 'x11',
  WEBKIT_DMABUF_RENDERER_FORCE_SHM: '1',
  XDG_DATA_HOME: path.join(profile, 'data'),
  XDG_CONFIG_HOME: path.join(profile, 'config'),
  XDG_CACHE_HOME: path.join(profile, 'cache'),
});
let driverProcess,
  id,
  base,
  driverLog = '';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const rpc = async (method, endpoint, body) => {
  const response = await fetch(`${base}${endpoint}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
    signal: AbortSignal.timeout(180_000),
  });
  const result = await response.json();
  assert(response.ok && !result.value?.error, JSON.stringify(result));
  return result.value;
};
const evaluate = (fn, arg) =>
  rpc('POST', `/session/${id}/execute/async`, {
    script: `const done=arguments[arguments.length-1]; Promise.resolve((${fn.toString()})(arguments[0])).then(value=>done({ok:true,value}),error=>done({ok:false,error:String(error)}));`,
    args: [arg ?? null],
  }).then((r) => {
    assert(r.ok, r.error);
    return r.value;
  });
async function open() {
  const listener = createServer();
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise((resolve) => listener.close(resolve));
  base = `http://127.0.0.1:${port}`;
  driverProcess = spawn(
    driver,
    [
      '--port',
      String(port),
      '--native-port',
      String(port + 1),
      '--native-host',
      '127.0.0.1',
      ...(process.env.TERRAFORM_NATIVE_WEBDRIVER
        ? ['--native-driver', process.env.TERRAFORM_NATIVE_WEBDRIVER]
        : []),
    ],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  driverProcess.stdout.on('data', (x) => (driverLog += x));
  driverProcess.stderr.on('data', (x) => (driverLog += x));
  let ready = false;
  for (let i = 0; i < 100; i++) {
    ready = await fetch(`${base}/status`)
      .then((r) => r.ok)
      .catch(() => false);
    if (ready) break;
    await sleep(100);
  }
  assert(ready, 'Native driver did not start');
  const session = await rpc('POST', '/session', {
    capabilities: {
      alwaysMatch: { browserName: 'wry', 'tauri:options': { application: wrapper } },
    },
  });
  id = session.sessionId;
  await rpc('POST', `/session/${id}/timeouts`, { script: 180_000 });
}
async function close() {
  if (!driverProcess) return;
  await fetch(`${base}/session/${id}`, {
    method: 'DELETE',
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
  try {
    process.kill(-driverProcess.pid, 'SIGTERM');
  } catch {}
  driverProcess = undefined;
}
try {
  await open();
  assert.equal(
    await evaluate(() => window.__TAURI_INTERNALS__.invoke('native_update_channel')),
    true
  );
  await evaluate(async () => {
    localStorage.setItem('terraform-update-sentinel', 'retained');
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('terraform-update-test', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('sentinel');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('sentinel', 'readwrite');
      tx.objectStore('sentinel').put('retained', 'save');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  const offered = await evaluate(() => window.__TAURI_INTERNALS__.invoke('native_update_check'));
  assert.deepEqual(offered, { version: '0.0.2', installed: false });
  let rejection = null;
  if (server) {
    rejection = await evaluate(async () => {
      try {
        await window.__TAURI_INTERNALS__.invoke('native_update_install', { version: '0.0.2' });
        return '';
      } catch (error) {
        return String(error);
      }
    });
    assert(rejection, 'An invalid signature was accepted');
    assert.equal(
      digest(await readFile(installed)),
      before,
      'Rejected download changed the installed image'
    );
    corrupt = false;
  }
  await evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('native_update_install', { version: '0.0.2' })
  );
  assert.equal(digest(await readFile(installed)), digest(release));
  assert.deepEqual(await evaluate(() => window.__TAURI_INTERNALS__.invoke('native_update_check')), {
    version: '0.0.2',
    installed: true,
  });
  await close();
  const version = execFileSync(installed, ['--appimage-extract-and-run', '--version'], {
    encoding: 'utf8',
    env,
    timeout: 60_000,
  }).trim();
  assert.match(version, /Terraform Together 0\.0\.2/);
  await open();
  const retained = await evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('terraform-update-test');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const saved = await new Promise((resolve, reject) => {
      const r = db.transaction('sentinel').objectStore('sentinel').get('save');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    db.close();
    return { localStorage: localStorage.getItem('terraform-update-sentinel'), indexedDB: saved };
  });
  assert.deepEqual(retained, { localStorage: 'retained', indexedDB: 'retained' });
  await writeFile(
    path.join(output, 'report.json'),
    JSON.stringify(
      {
        scope:
          mode === 'live'
            ? 'real AppImage updater and production HTTPS feed, isolated profile; published catalog unchanged'
            : 'real AppImage updater, isolated profile, loopback-only probe endpoint; production HTTPS pending separate check',
        beforeSha256: before,
        architecture,
        afterSha256: digest(release),
        signatureRejection: rejection,
        version,
        retained,
      },
      null,
      2
    ) + '\n'
  );
  console.log(
    `Signed AppImage ${mode} replacement and persistent profile checks passed${server ? '; signature rejection passed' : ''}.`
  );
} finally {
  await close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await writeFile(path.join(output, 'driver.log'), driverLog);
  await rm(profile, { recursive: true, force: true });
}
