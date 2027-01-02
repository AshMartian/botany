#!/usr/bin/env bash
# Exercise real Git hooks and failure/rollback behavior without touching live releases.
set -Eeuo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
# Keep unexpected failures inspectable; remove only a successful owned fixture.
trap 'fixture_status=$?; if (( fixture_status == 0 )); then rm -rf -- "$tmp"; else printf "Release fixture failed (status %s); preserved %s\n" "$fixture_status" "$tmp" >&2; fi' EXIT
trap 'fixture_status=$?; printf "Release fixture error: %s:%s status=%s command=%q\n" "${BASH_SOURCE[0]}" "$LINENO" "$fixture_status" "$BASH_COMMAND" >&2' ERR
# mktemp inherits setgid from disk-backed QA roots. Clear it only on this
# freshly created private fixture; publisher's exact-0700 check stays intact.
chmod 00700 "$tmp"
[[ $(stat -c %a "$tmp") == 700 ]]
export TMPDIR="$tmp" TERRAFORM_RELEASE_HOME="$tmp/release-state" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export TERRAFORM_RELEASE_SCRATCH="$TERRAFORM_RELEASE_HOME/scratch"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE TERRAFORM_RELEASE_ROOT
releaseRoot="$TERRAFORM_RELEASE_HOME"
mkdir -p -m 700 "$releaseRoot" "$releaseRoot/scratch" "$tmp/repo"
mkdir -p "$tmp/cache/node_modules/.bin"
for bin in vite tsc vitest; do ln -s /bin/true "$tmp/cache/node_modules/.bin/$bin"; done
printf '%s\n' '{"scripts":{"build":"old"},"dependencies":{"a":"1"}}' > "$tmp/cache/package.json"
printf '%s\n' '{"scripts":{"build":"new"},"dependencies":{"a":"1"}}' > "$tmp/repo/package.json"
for dir in cache repo; do echo '{}' > "$tmp/$dir/package-lock.json"; done
cache_matches() { node "$tools/dependency-cache.cjs" "$tmp/repo" "$tmp/cache"; }
cache_matches
echo '{"changed":true}' > "$tmp/repo/package-lock.json"
if cache_matches; then exit 1; fi
echo '{}' > "$tmp/repo/package-lock.json"
echo '{"dependencies":{"a":"2"}}' > "$tmp/repo/package.json"
if cache_matches; then exit 1; fi
cp "$tmp/cache/package.json" "$tmp/repo/package.json"
rm "$tmp/cache/node_modules/.bin/vitest"
if cache_matches; then exit 1; fi
echo 'Dependency cache checks passed.'
echo 'Checking hooks and excluded branches.'
cd "$tmp/repo"
git init -q -b main
git config user.name Fixture
git config user.email fixture@example.invalid
cp "$tools/post-commit" .git/hooks/
git add package.json package-lock.json
git commit --allow-empty -qm first
grep -qx refs/heads/main "$releaseRoot/request"
rm "$releaseRoot/request"
git switch -qc ipad-release
git commit --allow-empty -qm tablet
test ! -e "$releaseRoot/request"
git switch -qc feature
git commit --allow-empty -qm preview
test ! -e "$releaseRoot/request"
git switch -q main
printf '%s\n' "$PWD" >"$releaseRoot/repo"
mkdir -p "$tmp"/{older,live,broken}
touch "$tmp/older/index.html" "$tmp/live/index.html" "$tmp/broken/index.html"
ln -s "$tmp/live" "$releaseRoot/current"
ln -s "$tmp/older" "$releaseRoot/current.previous"
echo 'Checking refused candidate, failed artifact and rollback.'
printf '%s\n' refs/heads/feature > "$releaseRoot/request"
if "$tools/publish.sh" --queued; then exit 1; fi
test ! -e "$releaseRoot/request"
if "$tools/publish.sh" --artifact "$tmp/broken"; then exit 1; fi
test "$(readlink "$releaseRoot/current")" = "$tmp/live"
"$tools/publish.sh" --rollback
test "$(readlink "$releaseRoot/current")" = "$tmp/older"
test "$(readlink "$releaseRoot/current.previous")" = "$tmp/live"
echo 'Main hook, retired iPad and feature exclusion, failed candidate preservation and rollback passed.'

# The first request after an interruption reaps only publisher-owned candidates.
store="$releaseRoot/releases"
active="$store/20261201T000000Z-0123456789ab-ABC123"
prior="$store/20261101T000000Z-bootstrap-aBc123"
stale="$store/20261001T000000Z-bootstrap-def456"
scratch="$TERRAFORM_RELEASE_SCRATCH"
mkdir -p "$active" "$prior" "$stale" "$store/manual" "$releaseRoot/build.ABCDEFGH" \
  "$releaseRoot/build.personal-data" "$scratch/build.87654321" "$releaseRoot/deps.previous"
ln -s "$tmp/live" "$store/20260901T000000Z-bootstrap-abc123"
touch "$active/index.html" "$prior/index.html" "$releaseRoot/deps.previous/preserved"
ln -sfnT "$active" "$releaseRoot/current"
ln -sfnT "$prior" "$releaseRoot/current.previous"
printf '{"dirty":false,"revision":"%s"}\n' "$(git rev-parse HEAD)" > "$active/build-info.json"
echo docs > README.md
git add README.md
git commit -qm docs
"$tools/publish.sh" --queued | grep -F 'Release inputs unchanged'
test -f "$releaseRoot/current/index.html"
test -f "$releaseRoot/current.previous/index.html"
test -f "$releaseRoot/deps/preserved"
test ! -e "$stale"
test -d "$releaseRoot/build.personal-data"
test -d "$store/manual"
test -L "$store/20260901T000000Z-bootstrap-abc123"
test -f "$tmp/live/index.html"
test -z "$(find "$releaseRoot" "$scratch" -maxdepth 1 -name 'build.????????' -print -quit)"
echo 'Unchanged inputs, interrupted cleanup, dependency recovery and retention passed.'

# Test actual linked worktrees and the service's merge functions with no user hooks.
cp "$tools/post-commit" .git/hooks/post-merge
repo=$PWD
source "$tools/integration.sh"
git worktree add -qb codex/fixture "$tmp/agent"
git worktree add -qb agent/second "$tmp/second"
git -C "$tmp/agent" commit -qm 'draft' --allow-empty
test ! -d "$releaseRoot/pending"
submit() {
  git -C "$1" add .
  git -C "$1" commit -qm milestone -m 'Local-Release: ready'
}
# Bounded mock-only batch fixture; no npm, compiler, browser or admission.
bash "$tools/admission.test.sh"
echo one > "$tmp/agent/feature"
submit "$tmp/agent"
echo two > "$tmp/second/other"
submit "$tmp/second"
test "$(find "$releaseRoot/pending" -type f | wc -l)" = 2
claim() {
  base=$(main_head)
  rev=$base
  tip=''
  claim_release
  test -n "$tip"
  test "$(main_head)" = "$base"
  git merge-base --is-ancestor "$tip" "$rev"
  git merge-base --is-ancestor "$base" "$rev"
}
check_current() { test "$(main_head)" = "$base"; }
claim
advance_main
test ! -e "$releaseRoot/request"
claim
test "$(git show -s --format=%P "$rev" | wc -w)" = 2
advance_main
test -f feature
test -f other
test ! -e "$releaseRoot/request"
test -z "$(git status --porcelain)"
# Disjoint edits to the same file must survive the fast-forward, even when a
# second incoming path first collides with an untracked file.
name='screen reminder.txt'
seq 12 > "$tmp/agent/$name"
seq 12 > "$tmp/agent/included"
submit "$tmp/agent"
claim
advance_main
sed -i '1s/^/mine /' "$name"
# The second file is already byte-for-byte identical to the incoming version.
echo identical >> feature
echo identical >> "$tmp/agent/feature"
# Another agent included the local change and also edited a different line.
sed -i '1s/^/both /' included "$tmp/agent/included"
sed -i '12s/^/agent /' "$tmp/agent/included"
echo unrelated >> README.md
sed -i '12s/^/shared /' "$tmp/agent/$name"
echo release > "$tmp/agent/new file"
echo private > 'new file'
submit "$tmp/agent"
claim
if advance_main; then exit 1; fi
test "$(main_head)" = "$base"
test "$(cat 'new file')" = private
cmp feature "$tmp/agent/feature"
test "$(git show main:feature)" = one
test "$(head -1 included)" = 'both 1'
test "$(tail -1 included)" = 12
test "$(head -1 "$name")" = 'mine 1'
test "$(tail -1 "$name")" = 12
mv 'new file' "$tmp/untracked"
git add README.md
if advance_main; then exit 1; fi
test "$(main_head)" = "$base"
git restore --staged README.md
advance_main
test "$(head -1 "$name")" = 'mine 1'
test "$(tail -1 "$name")" = 'shared 12'
cmp included "$tmp/agent/included"
git diff --quiet -- included
test "$(git show "main:$name" | head -1)" = 1
test "$(tail -1 README.md)" = unrelated
test "$(cat 'new file')" = release
cmp feature "$tmp/agent/feature"
git diff --quiet -- feature
# If every overlap was included, no post-merge patch is needed.
echo same >> feature
echo same >> "$tmp/agent/feature"
submit "$tmp/agent"
claim
advance_main
cmp feature "$tmp/agent/feature"
git diff --quiet -- feature
git diff --cached --quiet
test -z "$(find "$releaseRoot/recovery" -mindepth 1 -print -quit)"
echo 'Verified unstaged restoration, unrelated edits, staged work and untracked collisions.'
# A real edit cannot collide silently with an automatic fast-forward.
echo local > feature
echo agent > "$tmp/agent/feature"
submit "$tmp/agent"
claim
if (set -e; advance_main); then exit 1; fi
test "$(cat feature)" = local
test "$(main_head)" = "$base"
git add feature
git commit -qm conflicting
rm "$releaseRoot/request"
git -C "$tmp/agent" hook run post-commit
base=$(main_head)
if (set -e; claim_release); then exit 1; fi
test "$(main_head)" = "$base"
test -z "$(git ls-files --unmerged)"
test -z "$(find "$releaseRoot/pending" -type f -print -quit)"
echo 'Independent submissions, fast-forward, merge, overlap and conflict protection passed.'
# Other agents can keep the queue busy for longer than an individual release's
# wait limit. Verify the already integrated second worktree independently.
(
  export response="$tmp/https-build-info.json"
  systemctl() { echo activating; }
  curl() { cat "$response"; }
  export -f systemctl curl
  status() { (cd "$1" && bash "$tools/status.sh"); }
  touch "$releaseRoot/pending/other-job"
  printf '{"dirty":false,"revision":"%s"}\n' "$(main_head)" > "$response"
  cp "$response" "$releaseRoot/current/build-info.json"
  status "$tmp/second"
  # The conflicting branch did not merge. A matching live main is insufficient.
  if status "$tmp/agent"; then exit 1; fi
  printf '{"dirty":true,"revision":"%s"}\n' "$(main_head)" > "$response"
  if status "$tmp/second"; then exit 1; fi
  cp "$releaseRoot/current/build-info.json" "$response"
  printf '\n' >> "$response"
  if status "$tmp/second"; then exit 1; fi
  cp "$releaseRoot/current/build-info.json" "$response"
  echo changed > index.html
  git add index.html
  git commit -qm 'Pending game update'
  if status "$tmp/second"; then exit 1; fi
  # Unrelated work cannot refresh a configured short stall limit.
  (
    export fixture_repo="$repo"
    printf '%s\n' unrelated > "$releaseRoot/pending/other-job"
    sleep() {
      if [[ -n ${advanced:-} ]]; then
        touch "$fixture_repo/wait-extended"
        exit 99
      fi
      advanced=1
      git -C "$fixture_repo" commit --allow-empty -qm 'Unrelated release during wait'
      SECONDS=21
    }
    export -f sleep
    if (cd "$tmp/second" && TERRAFORM_RELEASE_WAIT_SECONDS=20 bash "$tools/status.sh" --wait); then exit 1; fi
    test ! -e "$fixture_repo/wait-extended"
  )
  # The default outlasts one 120-minute service envelope without a refresh.
  (
    sleep() {
      if [[ -z ${advanced:-} ]]; then advanced=1; SECONDS=7300
      else
        printf '{"dirty":false,"revision":"%s"}\n' "$(git rev-parse main)" > "$response"
        cp "$response" "$releaseRoot/current/build-info.json"
        SECONDS=7600
      fi
    }
    export -f sleep
    (cd "$tmp/second" && env -u TERRAFORM_RELEASE_WAIT_SECONDS bash "$tools/status.sh" --wait)
  )
  echo next > index.html
  git add index.html
  git commit -qm 'Next pending game update'
  for bad_wait in 0 -1 1.5 08 86401 nonsense; do
    invalid_status=0
    invalid_output=$(cd "$tmp/second" && TERRAFORM_RELEASE_WAIT_SECONDS=$bad_wait bash "$tools/status.sh" --wait 2>&1) || invalid_status=$?
    [[ $invalid_status == 2 && $invalid_output == *TERRAFORM_RELEASE_WAIT_SECONDS* ]]
  done
  # A full service envelope may elapse with no main change. Another release then
  # advances main after the original deadline and this tip reaches HTTPS.
  git -C "$tmp/second" rev-parse HEAD > "$releaseRoot/pending/other-job"
  export fixture_repo="$repo" fixture_release_root="$releaseRoot"
  sleep() {
    if [[ -z ${advanced:-} ]]; then
      advanced=1
      SECONDS=7200
    elif [[ $advanced == 1 ]]; then
      advanced=2
      git -C "$fixture_repo" commit --allow-empty -qm 'Other release'
      SECONDS=7510
    else
      printf '{"dirty":false,"revision":"%s"}\n' "$(git rev-parse main)" > "$response"
      cp "$response" "$fixture_release_root/current/build-info.json"
      SECONDS=15100
    fi
  }
  export -f sleep
  (cd "$tmp/second" && env -u TERRAFORM_RELEASE_WAIT_SECONDS bash "$tools/status.sh" --wait)
)
echo 'Verified worktree status during another release and rejection of missing or stale builds.'
