import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('catalog publication is retryable, immutable, atomic and refuses downgrades', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'terraform-publish-'));
  const root = path.join(temp, 'store');
  const image = path.join(temp, 'test.AppImage');
  const signature = path.join(temp, 'test.sig');
  const artifact = (revision, arch = 'x86_64') => {
    const bytes = Buffer.alloc(21);
    bytes.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1]);
    bytes.set([0x41, 0x49, 0x02], 8);
    bytes.writeUInt16LE(arch === 'aarch64' ? 183 : 62, 18);
    bytes[20] = revision;
    return bytes;
  };
  await writeFile(image, artifact(1));
  await writeFile(signature, 'testSignature');
  const publish = (version, arch = 'x86_64') =>
    new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ['scripts/release/native/publish.mjs', version, image, signature, arch],
        {
          env: { ...process.env, TERRAFORM_NATIVE_STORE: root },
        }
      );
      let output = '';
      child.stderr.on('data', (x) => (output += x));
      child.on('exit', (code) => resolve({ code, output }));
    });
  try {
    let result = await publish('0.0.2');
    assert.equal(result.code, 0, result.output);
    const catalog = await realpath(path.join(root, 'current'));
    const manifest = JSON.parse(await readFile(path.join(catalog, 'latest.json'), 'utf8'));
    assert.equal(manifest.version, '0.0.2');
    assert.equal(manifest.platforms['linux-x86_64'].signature, 'testSignature');
    assert.match(
      manifest.platforms['linux-x86_64'].url,
      /^https:.*\/0\.0\.2\/x86_64\/TerraformTogether.AppImage$/
    );
    result = await publish('0.0.2', 'aarch64');
    assert.notEqual(result.code, 0);
    assert.match(result.output, /CPU does not match/);
    await writeFile(image, artifact(1, 'aarch64'));
    result = await publish('0.0.2', 'aarch64');
    assert.equal(result.code, 0, result.output);
    const combined = JSON.parse(await readFile(path.join(root, 'current/latest.json'), 'utf8'));
    assert.equal(combined.platforms['linux-x86_64'].url, manifest.platforms['linux-x86_64'].url);
    assert.match(combined.platforms['linux-aarch64'].url, /\/aarch64\//);
    assert.match(
      await readFile(path.join(root, 'current/latest-aarch64.txt'), 'utf8'),
      /^0\.0\.2\n/
    );
    await writeFile(image, artifact(1));
    result = await publish('0.0.2');
    assert.equal(result.code, 0, result.output);
    const retryCatalog = await realpath(path.join(root, 'current'));
    assert.notEqual(retryCatalog, catalog);
    result = await publish('0.0.1');
    assert.notEqual(result.code, 0);
    assert.equal(await realpath(path.join(root, 'current')), retryCatalog);
    await writeFile(image, artifact(2));
    result = await publish('0.0.2');
    assert.notEqual(result.code, 0);
    assert.match(result.output, /immutable/);
    assert.equal(await realpath(path.join(root, 'current')), retryCatalog);
    result = await publish('0.0.3');
    assert.equal(result.code, 0, result.output);
    assert.equal(await realpath(path.join(root, 'current')), retryCatalog);
    assert.match(
      await readFile(path.join(root, 'current/latest-aarch64.txt'), 'utf8'),
      /^0\.0\.2\n/
    );
    await writeFile(image, artifact(2, 'aarch64'));
    result = await publish('0.0.3', 'aarch64');
    assert.equal(result.code, 0, result.output);
    assert.equal(
      JSON.parse(await readFile(path.join(root, 'current/latest.json'), 'utf8')).version,
      '0.0.3'
    );
    assert.match(
      await readFile(path.join(root, 'current/latest-aarch64.txt'), 'utf8'),
      /^0\.0\.3\n/
    );
    assert.match(
      await readFile(path.join(root, 'current/latest-x86_64.txt'), 'utf8'),
      /^0\.0\.3\n/
    );
    await writeFile(image, Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
    result = await publish('0.0.4');
    assert.notEqual(result.code, 0);
    assert.match(result.output, /type-2 AppImage/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
