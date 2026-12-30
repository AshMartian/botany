import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, readlink } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('per-user installer integrates the launcher, verifies downloads, and preserves existing installs on failure', async () => {
  const temp = await mkdtemp(path.join(tmpdir(), 'terraform-installer-'));
  const image = Buffer.from('#!/bin/sh\nprintf "%s\\n" "$PWD" "$@"\n'),
    icon = Buffer.from('inert test icon');
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  let corrupt = false;
  const server = createServer((req, res) => {
    if (req.url.startsWith('/latest-'))
      res.end(`0.0.2\n${corrupt ? '0'.repeat(64) : sha(image)}\n${sha(icon)}\n`);
    else if (req.url === '/icon.png') res.end(icon);
    else if (req.url.endsWith('.AppImage')) res.end(image);
    else res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    TERRAFORM_NATIVE_URL: `http://127.0.0.1:${server.address().port}`,
    TERRAFORM_INSTALL_TEST: '1',
    XDG_DATA_HOME: path.join(temp, 'data'),
    XDG_BIN_HOME: path.join(temp, 'bin'),
  };
  const install = () =>
    new Promise((resolve) => {
      const child = spawn('sh', ['scripts/release/native/install.sh'], { env });
      let output = '';
      child.stdout.on('data', (x) => (output += x));
      child.stderr.on('data', (x) => (output += x));
      child.on('exit', (code) => resolve({ code, output }));
    });
  try {
    let result = await install();
    assert.equal(result.code, 0, result.output);
    const file = path.join(
      env.XDG_DATA_HOME,
      'terraform-together/native/TerraformTogether.AppImage'
    );
    assert.deepEqual(await readFile(file), image);
    assert.match(
      await readFile(
        path.join(env.XDG_DATA_HOME, 'applications/terraform-together.desktop'),
        'utf8'
      ),
      /X-TerraformTogether=true/
    );
    assert.match(await readlink(path.join(env.XDG_BIN_HOME, 'terraform-together')), /\/launch$/);
    const launch = await new Promise((resolve) => {
      const child = spawn(path.join(env.XDG_BIN_HOME, 'terraform-together'), ['--version'], {
        env,
      });
      let output = '';
      child.stdout.on('data', (x) => (output += x));
      child.on('exit', (code) => resolve({ code, output }));
    });
    assert.equal(launch.code, 0);
    assert.equal(launch.output, `${path.dirname(file)}\n--appimage-extract-and-run\n--version\n`);
    corrupt = true;
    result = await install();
    assert.notEqual(result.code, 0);
    assert.deepEqual(await readFile(file), image);
    corrupt = false;
    await rm(path.join(env.XDG_BIN_HOME, 'terraform-together'));
    await writeFile(path.join(env.XDG_BIN_HOME, 'terraform-together'), 'unrelated command');
    result = await install();
    assert.notEqual(result.code, 0);
    assert.match(result.output, /unrelated/);
    assert.equal(
      await readFile(path.join(env.XDG_BIN_HOME, 'terraform-together'), 'utf8'),
      'unrelated command'
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(temp, { recursive: true, force: true });
  }
});
