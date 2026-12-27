#!/usr/bin/env bash
# Exercise real Git hooks and failure/rollback behavior without touching live releases.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export HOME="$tmp/home" GIT_CONFIG_NOSYSTEM=1
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
home="$HOME/.local/share/terraform-ipad"
mkdir -p "$home" "$tmp/repo"
cd "$tmp/repo"
git init -q -b main
git config user.name Fixture
git config user.email fixture@example.invalid
cp "$tools/post-commit" .git/hooks/
git commit --allow-empty -qm first
grep -qx refs/heads/main "$home/request"
git switch -qc ipad-release
git commit --allow-empty -qm tablet
grep -qx refs/heads/ipad-release "$home/request"
rm "$home/request"
git switch -qc feature
git commit --allow-empty -qm preview
test ! -e "$home/request"
git switch -q main
printf '%s\n' "$PWD" >"$home/repo"
mkdir -p "$tmp"/{older,live,broken}
touch "$tmp/older/index.html" "$tmp/live/index.html" "$tmp/broken/index.html"
ln -s "$tmp/live" "$home/current"
ln -s "$tmp/older" "$home/current.previous"
printf '%s\n' refs/heads/feature > "$home/request"
if "$tools/publish.sh" --queued; then exit 1; fi
test ! -e "$home/request"
if "$tools/publish.sh" --artifact "$tmp/broken"; then exit 1; fi
test "$(readlink "$home/current")" = "$tmp/live"
"$tools/publish.sh" --rollback
test "$(readlink "$home/current")" = "$tmp/older"
test "$(readlink "$home/current.previous")" = "$tmp/live"
echo 'Main and iPad hooks, feature exclusion, failed candidate preservation and rollback passed.'
