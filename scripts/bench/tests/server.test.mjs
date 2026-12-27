import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { serveBuild } from '../server.mjs';

test('production server owns only its listener, serves assets, and rejects outside/hidden files', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'terraform-static-'));
  let server;
  const before = process.listeners('SIGTERM');
  try {
    await writeFile(path.join(folder, 'index.html'), '<html>production</html>');
    await writeFile(path.join(folder, 'game.js'), 'window.game = true;');
    await writeFile(path.join(folder, '.env'), 'private');
    await symlink(path.join(folder, '..'), path.join(folder, 'outside'));
    server = await serveBuild(folder);
    assert.deepEqual(process.listeners('SIGTERM'), before);
    assert.equal(await (await fetch(server.url)).text(), '<html>production</html>');
    assert.match(
      (await fetch(new URL('game.js', server.url))).headers.get('content-type'),
      /javascript/
    );
    assert.equal((await fetch(new URL('.env', server.url))).status, 403);
    assert.equal((await fetch(new URL('outside/', server.url))).status, 403);
    assert.equal((await fetch(new URL('missing.raw', server.url))).status, 404);
    await server.close();
    await assert.rejects(fetch(server.url));
  } finally {
    await server?.close();
    await rm(folder, { recursive: true, force: true });
  }
});
