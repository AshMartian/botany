#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, readlinkSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

function git(cwd, ...args) {
  return execFileSync('git', ['-c', `safe.directory=${cwd}`, ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

function lockHash(root) {
  const lock = join(root, 'package-lock.json');
  return existsSync(lock) ? createHash('sha256').update(readFileSync(lock)).digest('hex') : null;
}

function installedDependencyFindings(root, modules) {
  const manifestPath = join(root, 'package.json');
  const lockPath = join(root, 'package-lock.json');
  if (!existsSync(manifestPath) || !existsSync(lockPath)) return [];

  let manifest, lock;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch (error) {
    return [{ name: 'package.json/package-lock.json', issue: `cannot parse (${error.message})` }];
  }

  const dependencies = new Map();
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      const optional = field === 'optionalDependencies';
      dependencies.set(name, {
        optional: (dependencies.get(name)?.optional ?? true) && optional,
      });
    }
  }

  const findings = [];
  for (const [name, { optional }] of dependencies) {
    const entry = lock.packages?.[`node_modules/${name}`];
    if (!entry?.version) {
      findings.push({ name, issue: 'missing lock entry' });
      continue;
    }
    const packagePath = join(modules, ...name.split('/'), 'package.json');
    try {
      const installed = JSON.parse(readFileSync(packagePath, 'utf8'));
      if (installed.version !== entry.version)
        findings.push({
          name,
          issue: `lock=${entry.version} installed=${installed.version ?? 'unknown'}`,
        });
    } catch (error) {
      if (error.code !== 'ENOENT' || !optional)
        findings.push({ name, issue: `missing or unreadable ${entry.version}` });
    }
  }
  return findings;
}

function within(path, parent) {
  const fromParent = relative(resolve(parent), resolve(path));
  return (
    fromParent === '' ||
    (fromParent !== '..' && !fromParent.startsWith(`..${sep}`) && !isAbsolute(fromParent))
  );
}

const cwd = realpathSync(process.cwd());
const repo = realpathSync(
  process.argv[2] ? resolve(process.argv[2]) : git(cwd, 'rev-parse', '--show-toplevel')
);
const records = git(repo, 'worktree', 'list', '--porcelain')
  .split('\n')
  .filter((line) => line.startsWith('worktree '))
  .map((line) => realpathSync(line.slice('worktree '.length)))
  .map((root) => ({ root, lock: lockHash(root), modules: join(root, 'node_modules') }));
const ownerByModules = new Map(records.map((record) => [resolve(record.modules), record]));
const findings = [];
const installsByHash = new Map();
const linksByTarget = new Map();

for (const record of records) {
  if (record.lock) {
    const installs = installsByHash.get(record.lock) ?? [];
    installs.push(record.root);
    installsByHash.set(record.lock, installs);
  }

  let stat;
  try {
    stat = lstatSync(record.modules);
  } catch (error) {
    if (error.code !== 'ENOENT')
      findings.push(`ERROR cannot inspect ${record.modules}: ${error.message}`);
    continue;
  }
  if (!stat.isSymbolicLink()) continue;

  let target;
  try {
    target = realpathSync(record.modules);
  } catch {
    findings.push(`DANGLING ${record.root}: ${record.modules} -> ${readlinkSync(record.modules)}`);
    continue;
  }
  const consumers = linksByTarget.get(target) ?? [];
  consumers.push(record);
  linksByTarget.set(target, consumers);

  const owner = ownerByModules.get(resolve(target));
  if (owner && owner.lock && record.lock && owner.lock !== record.lock) {
    findings.push(
      `LOCK MISMATCH ${record.root} (${record.lock.slice(0, 12)}) -> ${owner.root} (${owner.lock.slice(0, 12)})`
    );
  } else if (!owner) {
    findings.push(
      `UNVERIFIED TARGET ${record.root}: ${target} has no registered worktree lockfile to compare`
    );
  }
  for (const volatile of ['/tmp', '/dev/shm', '/run/user']) {
    if (within(target, volatile)) findings.push(`VOLATILE TARGET ${record.root}: ${target}`);
  }
  if (within(target, '/home')) findings.push(`HOME TARGET ${record.root}: ${target}`);
}

for (const record of records) {
  const installIssues = installedDependencyFindings(record.root, record.modules);
  if (installIssues.length) {
    const examples = installIssues.slice(0, 5).map(({ name, issue }) => `${name} (${issue})`);
    const remainder = installIssues.length - examples.length;
    findings.push(
      `INCOMPLETE DIRECT INSTALL ${record.root}: ${installIssues.length} issue(s): ${examples.join(', ')}${remainder ? `, and ${remainder} more` : ''}`
    );
  }
}

try {
  const cache = execFileSync('npm', ['config', 'get', 'cache'], {
    cwd: repo,
    encoding: 'utf8',
  }).trim();
  if (within(cache, '/home'))
    findings.push(
      `HOME CACHE ${cache}; set npm_config_cache=/mnt/TeeBee/agent-sandboxes/npm-cache for installs`
    );
  for (const volatile of ['/tmp', '/dev/shm', '/run/user']) {
    if (within(cache, volatile)) findings.push(`VOLATILE CACHE ${cache}`);
  }
} catch (error) {
  findings.push(`CACHE UNKNOWN npm config get cache failed: ${error.message}`);
}

console.log(`Worktrees: ${records.length}`);
console.log(`Distinct package-lock hashes: ${installsByHash.size}`);
for (const [hash, roots] of installsByHash) {
  const real = roots.filter((root) => {
    try {
      return lstatSync(join(root, 'node_modules')).isDirectory();
    } catch {
      return false;
    }
  });
  if (real.length > 1) {
    findings.push(
      `DUPLICATE INSTALLS ${hash.slice(0, 12)}: ${real.length} real node_modules directories`
    );
  }
}
for (const [target, consumers] of linksByTarget) {
  if (consumers.length > 1) console.log(`Shared target (${consumers.length}): ${target}`);
}
console.log(`Findings: ${findings.length}`);
for (const finding of findings) console.log(`- ${finding}`);
if (findings.length) process.exitCode = 1;
