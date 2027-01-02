#!/usr/bin/env bash
# Isolated orchestration fixture: fake tools only, no host queue or live service.
set -Eeuo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
fixture=$(mktemp -d)
# Keep unexpected failures inspectable; remove only a successful owned fixture.
trap 'fixture_status=$?; if (( fixture_status == 0 )); then rm -rf -- "$fixture"; else printf "Release fixture failed (status %s); preserved %s\n" "$fixture_status" "$fixture" >&2; fi' EXIT
trap 'fixture_status=$?; printf "Release fixture error: %s:%s status=%s command=%q\n" "${BASH_SOURCE[0]}" "$LINENO" "$fixture_status" "$BASH_COMMAND" >&2' ERR
# mktemp inherits setgid from disk-backed QA roots. Clear it only on this
# freshly created private fixture; publisher's exact-0700 check stays intact.
chmod 00700 "$fixture"
[[ $(stat -c %a "$fixture") == 700 ]]
export TMPDIR="$fixture" TERRAFORM_RELEASE_ROOT="$fixture/release-state" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE TERRAFORM_QA_LEASE TERRAFORM_RELEASE_HOME TERRAFORM_RELEASE_SCRATCH
releaseRoot="$TERRAFORM_RELEASE_ROOT"
repo="$fixture/repo"
mkdir -p "$releaseRoot"/{tools,pending} "$repo" "$fixture/bin" "$fixture/live"
cp "$tools"/{publish.sh,validate.sh,integration.sh,dependency-cache.cjs} "$releaseRoot/tools/"
export fixture_log="$fixture/phases" fixture_tool="$fixture/tool.mjs" fixture_release_root="$releaseRoot" fixture_repo="$repo"
# A private mock guard tests orchestration, not the real guard's authentication.
cat > "$releaseRoot/tools/host-resources.mjs" <<'JS'
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
export function assertQaAdmission() {
  assert.equal(process.env.fixture_lease, 'owned-batch', 'validator entered without admission');
  assert.equal(spawnSync('flock', ['-n', process.env.fixture_release_root + '/lock', 'true']).status, 1,
    'publisher parent must retain its lock');
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [run, kind, ...args] = process.argv.slice(2);
  assert.equal(run, 'run');
  const split = args.indexOf('--');
  const nested = process.env.fixture_lease === 'owned-batch';
  assert.equal(kind, nested ? '--kind=browser' : '--kind=build');
  assert.deepEqual(args.slice(0, split), nested ? [] : ['--wait-ms=3600000', '--timeout-ms=2700000']);
  appendFileSync(process.env.fixture_log, nested ? 'nested-browser\n' : 'admission\n');
  if (process.env.fixture_busy) process.exit(75);
  const child = spawnSync(args[split + 1], args.slice(split + 2), {
    env: { ...process.env, fixture_lease: 'owned-batch' }, stdio: 'inherit',
  });
  const code = child.status ?? ({ SIGTERM: 143, SIGINT: 130 }[child.signal] || 1);
  process.exit(code === 75 ? 1 : code);
}
JS
cat > "$fixture_tool" <<'JS'
#!/usr/bin/env node
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { spawnSync } from 'node:child_process';
const tool = basename(process.argv[1]);
assert.equal(process.env.fixture_lease, 'owned-batch');
assert.equal(existsSync(`/proc/${process.ppid}/fd/9`), false, 'worker must not inherit publisher fd 9');
appendFileSync(process.env.fixture_log, tool + '\n');
if (process.env.fixture_fail === tool) process.exit(Number(process.env.fixture_code || 1));
if (process.env.fixture_signal === tool) process.kill(process.pid, 'SIGTERM');
if (tool === 'npm') {
  assert.deepEqual(process.argv.slice(2), ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline']);
  mkdirSync('node_modules/.bin', { recursive: true });
  for (const name of ['vite', 'tsc', 'vitest']) symlinkSync(process.env.fixture_tool, 'node_modules/.bin/' + name);
} else if (tool === 'tsc') {
  assert.deepEqual(process.argv.slice(2), ['--noEmit', '--project', 'tsconfig.json']);
  assert.equal(readFileSync('src/main.ts', 'utf8'), 'committed\n');
  if (process.env.fixture_supersede === 'main') writeFileSync(process.env.fixture_release_root + '/request', 'refs/heads/main\n');
  if (process.env.fixture_supersede === 'branch') assert.equal(spawnSync('git', ['-C', process.env.fixture_repo,
    'update-ref', 'refs/heads/codex/candidate', process.env.fixture_newtip]).status, 0);
} else if (tool === 'vitest') {
  assert.deepEqual(process.argv.slice(2), process.env.fixture_direct
    ? ['run', '--minWorkers=1', '--maxWorkers=2', 'src/tests/features/Worksite.spec.ts']
    : ['run', '--minWorkers=1', '--maxWorkers=2', 'src/tests']);
} else if (tool === 'vite') {
  assert.deepEqual(process.argv.slice(2), ['build', '--config', 'vite.app.config.ts']);
  mkdirSync('dist-app/resources/graphics', { recursive: true });
  mkdirSync('dist-app/assets');
  for (const name of ['index.html', 'resources/graphics/levels.json', 'game-sw.js']) writeFileSync('dist-app/' + name, 'fixture');
  writeFileSync('dist-app/assets/app.js', 'x'.repeat(5000));
  const version = JSON.parse(readFileSync('package.json')).version;
  writeFileSync('dist-app/build-info.json', JSON.stringify({ version,
    revision: process.env.fixture_bad_identity ? 'wrong' : process.env.TERRAFORM_ARCHIVE_REV }));
}
JS
chmod +x "$fixture_tool"
ln -s "$fixture_tool" "$fixture/bin/npm"
export PATH="$fixture/bin:$PATH" NODE_OPTIONS="${NODE_OPTIONS:-} --preserve-symlinks-main"
cat > "$releaseRoot/tools/check.mjs" <<'JS'
import assert from 'node:assert/strict';
import { appendFileSync, existsSync } from 'node:fs';
appendFileSync(process.env.fixture_log, 'smoke\n');
assert.equal(process.env.fixture_lease, 'owned-batch');
assert.ok(existsSync('dist-app/assets/app.js.gz'), 'packaging must finish before smoke');
if (process.env.fixture_fail === 'smoke') process.exit(1);
JS
printf 'setInterval(() => {}, 1000)\n' > "$releaseRoot/tools/host.cjs"
# No socket is opened. Only the publisher's owned host lifetime is exercised.
sleep() { :; }
curl() { cat dist-app/index.html; }
export -f sleep curl
printf fixture > "$fixture/live/index.html"
ln -s "$fixture/live" "$releaseRoot/current"
printf '%s\n' "$repo" > "$releaseRoot/repo"
git -C "$repo" init -qb main
git -C "$repo" config user.name Fixture
git -C "$repo" config user.email fixture@example.invalid
mkdir -p "$repo"/{src/tests/features,public}
printf committed > "$repo/README.md"
printf 'committed\n' > "$repo/src/main.ts"
printf apple-touch-icon > "$repo/index.html"
printf '{"version":"1.0.0"}\n' > "$repo/package.json"
printf '{}\n' > "$repo/package-lock.json"
touch "$repo"/{vite.app.config.ts,tsconfig.json,public/game-sw.js,src/tests/features/Worksite.spec.ts}
git -C "$repo" add .
git -C "$repo" commit -qm base
base=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" switch -qc codex/candidate
printf changed > "$repo/README.md"
git -C "$repo" commit -qam candidate -m 'Local-Release: ready'
tip=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" commit --allow-empty -qm 'newer draft'
export fixture_newtip=$(git -C "$repo" rev-parse HEAD)
git -C "$repo" switch -q main
git -C "$repo" update-ref refs/heads/codex/candidate "$tip"
# Working source changes must never leak into the archived candidate.
printf dirty > "$repo/src/main.ts"
queue() {
  rm -f "$releaseRoot/request" "$releaseRoot"/pending/*
  printf 'refs/heads/codex/candidate\n%s\n' "$tip" > "$releaseRoot/pending/candidate"
  : > "$fixture_log"
}
preserved() {
  [[ $(git -C "$repo" rev-parse main) == "$base" ]]
  [[ $(readlink "$releaseRoot/current") == "$fixture/live" ]]
  [[ $(cat "$repo/src/main.ts") == dirty ]]
  [[ ! -e "$releaseRoot/deps.previous" ]]
  [[ -z $(find "$releaseRoot" "$releaseRoot/scratch" -maxdepth 1 -name 'build.????????' -print -quit) ]]
}
run_status() {
  local expected=$1 status=0
  shift
  env "$@" bash "$releaseRoot/tools/publish.sh" --queued || status=$?
  [[ $status == "$expected" ]]
  preserved
}
# Both installed and source entry points fail before cache/input side effects.
if bash "$releaseRoot/tools/validate.sh" bad bad bad bad bad bad bad bad bad bad; then exit 1; fi
if bash "$tools/validate.sh"; then exit 1; fi
[[ ! -e "$fixture_log" && ! -e "$releaseRoot/deps" ]]
queue
run_status 0 fixture_busy=1
grep -qx "$tip" "$releaseRoot"/pending/*
[[ $(cat "$fixture_log") == admission ]]
queue
run_status 1 fixture_fail=npm
[[ $(cat "$fixture_log") == $'admission\nnpm' && ! -e "$releaseRoot/deps" ]]
queue
run_status 1 fixture_fail=smoke
expected=$'admission\nnpm\ntsc\nvitest\nvite\nnested-browser\nsmoke'
[[ $(cat "$fixture_log") == "$expected" ]]
queue
run_status 1 fixture_fail=smoke
[[ $(cat "$fixture_log") == "${expected/$'npm\n'/}" ]]
for phase in tsc vitest vite; do
  queue
  run_status 1 fixture_fail="$phase"
  [[ $(head -1 "$fixture_log") == admission ]]
  [[ $(tail -1 "$fixture_log") == "$phase" ]]
  [[ $(rg -c '^admission$' "$fixture_log") == 1 ]]
  [[ -z $(find "$releaseRoot/pending" -type f -print -quit) ]]
done
# An admitted command returning 75 is failure, never queue deferral.
queue
run_status 1 fixture_fail=tsc fixture_code=75
[[ -z $(find "$releaseRoot/pending" -type f -print -quit) ]]
queue
run_status 124 fixture_fail=tsc fixture_code=124
queue
run_status 143 fixture_signal=tsc
queue
run_status 1 fixture_bad_identity=1
[[ $(tail -1 "$fixture_log") == vite ]]
queue
run_status 0 fixture_supersede=main
[[ $(cat "$fixture_log") == $'admission\ntsc' ]]
grep -qx "$tip" "$releaseRoot"/pending/*
queue
run_status 0 fixture_supersede=branch
[[ $(cat "$fixture_log") == $'admission\ntsc' ]]
[[ -z $(find "$releaseRoot/pending" -type f -print -quit) ]]
# Artifact bootstrap still packages and checks the browser under the same lease.
queue
mkdir -p "$fixture/artifact"/{resources/graphics,assets}
for file in index.html game-sw.js resources/graphics/levels.json; do
  printf fixture > "$fixture/artifact/$file"
done
head -c 5000 /dev/zero > "$fixture/artifact/assets/app.js"
status=0
env fixture_fail=smoke bash "$releaseRoot/tools/publish.sh" --artifact "$fixture/artifact" || status=$?
[[ $status == 1 && $(cat "$fixture_log") == $'admission\nnested-browser\nsmoke' ]]
preserved
# Direct-main verification preserves its focused suite.
rm -f "$releaseRoot/request"
: > "$fixture_log"
export fixture_direct=1
bash "$releaseRoot/tools/publish.sh" --verify
preserved
[[ $(cat "$fixture_log") == $'admission\ntsc\nvitest\nvite\nnested-browser\nsmoke' ]]
echo 'Single candidate admission, cold/warm caches, failures, stale inputs and focused/full checks passed.'
