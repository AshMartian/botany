import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';

test('native catalog is isolated, revalidated and atomically switchable beside the existing game', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'terraform-native-host-'));
  for (const d of ['web', 'first', 'next']) await mkdir(path.join(temp, d));
  await writeFile(path.join(temp, 'web/index.html'), 'existing game');
  await writeFile(path.join(temp, 'first/latest.json'), 'first');
  await mkdir(path.join(temp, 'first/releases/0.0.2'), { recursive: true });
  await writeFile(path.join(temp, 'first/releases/0.0.2/client.AppImage'), 'test artifact');
  await writeFile(path.join(temp, 'next/latest.json'), 'next');
  await writeFile(path.join(temp, 'private.key'), 'not a real key');
  await symlink(path.join(temp, 'first'), path.join(temp, 'current'));
  const socket = createServer();
  await new Promise((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const child = spawn(
    process.execPath,
    ['scripts/release/local/host.mjs', path.join(temp, 'web'), String(port)],
    { env: { ...process.env, TERRAFORM_NATIVE_ROOT: path.join(temp, 'current') }, stdio: 'ignore' }
  );
  try {
    const url = `http://127.0.0.1:${port}`;
    for (let n = 0; n < 100; n++) {
      try {
        if ((await fetch(url)).ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    assert.equal(await (await fetch(url)).text(), 'existing game');
    let response = await fetch(url + '/native/latest.json');
    assert.equal(await response.text(), 'first');
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    response = await fetch(url + '/native/releases/0.0.2/client.AppImage');
    assert.equal(response.headers.get('cache-control'), 'public,max-age=31536000,immutable');
    await symlink(path.join(temp, 'next'), path.join(temp, 'switch'));
    await rename(path.join(temp, 'switch'), path.join(temp, 'current'));
    assert.equal(await (await fetch(url + '/native/latest.json')).text(), 'next');
    assert.equal((await fetch(url + '/native/private.key')).status, 404);
    assert.equal((await fetch(url + '/native/%2e%2e%2fprivate.key')).status, 403);
    assert.equal(await (await fetch(url)).text(), 'existing game');
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => child.once('exit', resolve));
    await rm(temp, { recursive: true, force: true });
  }
});
