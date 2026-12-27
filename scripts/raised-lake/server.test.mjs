import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { get } from 'node:http';
import { serveLakeBuild } from './server.mjs';

const rawGet = (origin, pathname) =>
  new Promise((resolve, reject) => {
    get({ hostname: '127.0.0.1', port: new URL(origin).port, path: pathname }, (response) => {
      let body = '';
      response.on('data', (x) => (body += x));
      response.on('end', () => resolve({ status: response.statusCode, body }));
    }).on('error', reject);
  });
test('isolated lake directory serves its entry without an index and blocks traversal/symlink escape', async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'raised-lake-server-'));
  const root = path.join(temporary, 'artifact');
  await mkdir(root);
  await writeFile(path.join(root, 'raised-lake.html'), '<main>finite lake</main>');
  await writeFile(path.join(root, 'worker.js'), 'postMessage("ready")');
  await writeFile(path.join(temporary, 'private.txt'), 'outside sentinel');
  await symlink(path.join(temporary, 'private.txt'), path.join(root, 'escape.txt'));
  const server = await serveLakeBuild(root);
  try {
    assert.equal(await (await fetch(server.url)).text(), '<main>finite lake</main>');
    assert.equal(
      await (await fetch(server.url + 'raised-lake.html')).text(),
      '<main>finite lake</main>'
    );
    const head = await fetch(server.url + 'worker.js', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.match(head.headers.get('content-type'), /javascript/);
    assert.equal(await head.text(), '');
    assert.equal((await fetch(server.url + 'missing')).status, 404);
    assert.equal((await fetch(server.url, { method: 'POST' })).status, 405);
    for (const route of ['/%2e%2e%2fprivate.txt', '/.hidden', '/escape.txt']) {
      const result = await rawGet(server.url, route);
      assert.equal(result.status, 403);
      assert.doesNotMatch(result.body, /outside sentinel/);
    }
  } finally {
    await server.close();
    await rm(temporary, { recursive: true, force: true });
  }
});
