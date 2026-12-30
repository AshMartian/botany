#!/usr/bin/env node
// Publish immutable signed AppImages; expose a new catalog only after every file exists.
import assert from 'node:assert/strict';
import semver from 'semver';
import { createHash } from 'node:crypto';
import {
  mkdir,
  readFile,
  writeFile,
  copyFile,
  readdir,
  symlink,
  rename,
  realpath,
  rm,
} from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

const [version, imageArg, signatureArg, arch = 'x86_64'] = process.argv.slice(2);
assert.match(version || '', /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/, 'Provide a release semver');
assert(semver.valid(version), 'Provide a valid release semver');
assert(['x86_64', 'aarch64'].includes(arch));
const root =
  process.env.TERRAFORM_NATIVE_STORE || path.join(homedir(), '.local/share/terraform-native');
const origin =
  process.env.TERRAFORM_NATIVE_ORIGIN || 'https://ashbox.tailb01c12.ts.net:4175/native';
assert(new URL(origin).protocol === 'https:', 'Production release URLs require HTTPS');
const image = await readFile(imageArg);
assert(
  image.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])),
  'Expected an AppImage ELF'
);
assert(
  image.subarray(8, 11).equals(Buffer.from([0x41, 0x49, 0x02])),
  'Expected a type-2 AppImage, not a raw executable'
);
assert(
  image.length >= 20 && image[4] === 2 && image[5] === 1,
  'Expected a little-endian ELF64 AppImage'
);
assert.equal(
  image.readUInt16LE(18),
  arch === 'aarch64' ? 183 : 62,
  'AppImage CPU does not match the published architecture'
);
const signature = (await readFile(signatureArg, 'utf8')).trim();
assert(signature && !/\s/.test(signature), 'Expected a Tauri signature file');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');
await mkdir(root, { recursive: true });
const lock = path.join(root, '.publish-lock');
await mkdir(lock); // Serialize architecture additions and catalog swaps.
try {
  let previous = {};
  try {
    previous = JSON.parse(
      await readFile(path.join(await realpath(path.join(root, 'current')), 'latest.json'), 'utf8')
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  assert(
    !previous.version || !semver.lt(version, previous.version),
    'Refusing to publish an older release as latest'
  );
  const release = path.join(root, 'releases', version, arch);
  await mkdir(path.dirname(release), { recursive: true });
  try {
    // A retry may reuse identical immutable content, never overwrite it.
    assert.equal(
      sha256(await readFile(path.join(release, 'TerraformTogether.AppImage'))),
      sha256(image),
      'Release content is immutable'
    );
    assert.equal(
      (await readFile(path.join(release, 'TerraformTogether.AppImage.sig'), 'utf8')).trim(),
      signature,
      'Release signature is immutable'
    );
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const staging = path.join(path.dirname(release), `.staging-${process.pid}`);
    await mkdir(staging);
    try {
      await writeFile(path.join(staging, 'TerraformTogether.AppImage'), image, { mode: 0o755 });
      await writeFile(path.join(staging, 'TerraformTogether.AppImage.sig'), signature + '\n');
      await writeFile(path.join(staging, 'sha256.txt'), sha256(image) + '\n');
      await rename(staging, release);
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  const architectures = (await readdir(path.dirname(release))).filter((a) =>
    ['x86_64', 'aarch64'].includes(a)
  );
  const required = Object.keys(previous.platforms || {}).map((p) => p.slice('linux-'.length));
  const missing = required.filter((a) => !architectures.includes(a));
  if (missing.length) {
    // Keep every installed architecture on the prior complete release until the
    // complete next version exists. Never point a newer manifest at older bytes.
    console.log(
      `Staged signed ${version} ${arch}; waiting for ${missing.join(', ')} before publication.`
    );
  } else {
    const catalog = path.join(root, 'catalogs', `${Date.now()}-${process.pid}`);
    await mkdir(path.join(catalog, 'releases'), { recursive: true });
    for (const name of await readdir(path.join(root, 'releases'))) {
      await symlink(path.join(root, 'releases', name), path.join(catalog, 'releases', name), 'dir');
    }
    const icon = await readFile('src-tauri/icons/128x128@2x.png');
    await writeFile(path.join(catalog, 'icon.png'), icon);
    await copyFile('scripts/release/native/install.sh', path.join(catalog, 'install.sh'));
    const platforms = {};
    for (const architecture of architectures) {
      platforms[`linux-${architecture}`] = {
        signature: (
          await readFile(
            path.join(root, 'releases', version, architecture, 'TerraformTogether.AppImage.sig'),
            'utf8'
          )
        ).trim(),
        url: `${origin}/releases/${version}/${architecture}/TerraformTogether.AppImage`,
      };
    }
    await writeFile(
      path.join(catalog, 'latest.json'),
      JSON.stringify(
        {
          version,
          notes: 'Terraform Together native client update.',
          pub_date: new Date().toISOString(),
          platforms,
        },
        null,
        2
      ) + '\n'
    );
    for (const platform of Object.keys(platforms)) {
      const architecture = platform.slice('linux-'.length);
      const hash = (
        await readFile(path.join(root, 'releases', version, architecture, 'sha256.txt'), 'utf8')
      ).trim();
      await writeFile(
        path.join(catalog, `latest-${architecture}.txt`),
        `${version}\n${hash}\n${sha256(icon)}\n`
      );
    }
    await symlink(catalog, path.join(root, `current.next-${process.pid}`), 'dir');
    await rename(path.join(root, `current.next-${process.pid}`), path.join(root, 'current'));
    console.log(`Published signed ${version} ${arch} catalog at ${origin}/`);
  }
} finally {
  await rm(lock, { recursive: true, force: true });
}
