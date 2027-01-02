#!/usr/bin/env bash
set -euo pipefail
# Executed by the user service. Never build in the live checkout or served directory.
releaseRoot="${TERRAFORM_RELEASE_HOME:-${TERRAFORM_RELEASE_ROOT:-/mnt/sammy/Terraform-Together}}"
repo=$(cat "$releaseRoot/repo")
store="$releaseRoot/releases"
mkdir -p "$store" "$releaseRoot/npm-cache"
exec 9>"$releaseRoot/lock"
flock 9
is_posix_fs() {
  case "$(stat -f -c %T "$1" 2>/dev/null || true)" in
    fuse|fuseblk|ntfs|ntfs3|vfat|exfat|msdos) return 1 ;;
    *) return 0 ;;
  esac
}
is_safe_dir() {
  local dir=$1
  [[ -d "$dir" && ! -L "$dir" ]] || return 1
  if is_posix_fs "$dir"; then [[ -O "$dir" ]]; else [[ -w "$dir" ]]; fi
}
# Only this publisher uses these names. All cleanup and promotion share the lock.
prune_releases() {
  local current previous dir
  current=$(readlink -f "$releaseRoot/current" || true)
  previous=$(readlink -f "$releaseRoot/current.previous" || true)
  [[ -f "$current/index.html" && ! -L "$store" ]] || return 0
  for dir in "$store"/*; do
    is_safe_dir "$dir" || continue
    [[ ${dir##*/} =~ ^[0-9]{8}T[0-9]{6}Z-(bootstrap|[a-f0-9]{12})-[a-zA-Z0-9]{6}$ ]] || continue
    [[ ! "$dir" -ef "$current" && ! "$dir" -ef "$previous" ]] || continue
    rm -r --one-file-system -- "$dir"
  done
}
remove_staging() {
  local dir
  for dir in "$1"/build.????????; do
    is_safe_dir "$dir" && [[ ${dir##*/} =~ ^build\.[a-zA-Z0-9]{8}$ ]] || continue
    rm -r --one-file-system -- "$dir"
  done
}
# A process killed during a cache replacement can leave the previous install here.
if [[ -d "$releaseRoot/deps.previous" ]]; then
  if [[ -d "$releaseRoot/deps" ]]; then rm -r -- "$releaseRoot/deps.previous"
  else mv -T "$releaseRoot/deps.previous" "$releaseRoot/deps"; fi
fi
remove_staging "$releaseRoot"
prune_releases
scratchRoot="${TERRAFORM_RELEASE_SCRATCH:-$releaseRoot/scratch}"
if [[ ! -e "$scratchRoot" ]]; then mkdir -m 700 "$scratchRoot"; fi
if is_posix_fs "$scratchRoot"; then
  [[ -d "$scratchRoot" && -O "$scratchRoot" && ! -L "$scratchRoot" && $(stat -c %a "$scratchRoot") == 700 ]]
else
  [[ -d "$scratchRoot" && ! -L "$scratchRoot" && -w "$scratchRoot" ]]
fi
remove_staging "$scratchRoot"
tmp=$(mktemp -d "$releaseRoot/build.XXXXXXXX")
scratch=''
pid=''
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  if [[ -n "$scratch" && -d "$scratch" ]]; then rm -r --one-file-system -- "$scratch"; fi
  rm -r --one-file-system -- "$tmp"
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
source "$(dirname "$0")/integration.sh"
branch=refs/heads/main
tip=''
if [[ ${1:-} == --queued ]]; then sleep 5; fi
base=$(main_head)
rev=$base
if [[ ${1:-} == --queued ]]; then claim_release; fi
link_release() { ln -s "$1" "$tmp/switch" && mv -Tf "$tmp/switch" "$2"; }
old=$(readlink "$releaseRoot/current" || true)
if [[ ${1:-} == --rollback ]]; then
  previous=$(readlink "$releaseRoot/current.previous")
  test -f "$previous/index.html"
  link_release "$previous" "$releaseRoot/current"
  link_release "$old" "$releaseRoot/current.previous"
  echo "Restored $previous"
  exit 0
fi
mode=${1:-}
requeue_current() {
  # Never replace a newer submission that arrived while this one was waiting.
  if [[ -n "$tip" ]]; then
    local key
    key=$(printf '%s' "$branch" | git -C "$repo" hash-object --stdin)
    ln "$tmp/request" "$releaseRoot/pending/$key" 2>/dev/null || test -f "$releaseRoot/pending/$key"
  elif [[ ! -e "$releaseRoot/request" ]]; then
    (set -o noclobber; printf '%s\n' refs/heads/main > "$releaseRoot/request") || test -f "$releaseRoot/request"
  fi
}
check_current() {
  [[ "$mode" == --queued ]] || return 0
  if [[ $(main_head) != "$base" || -e "$releaseRoot/request" ]]; then
    echo "Superseded $rev before $1"
    requeue_current
    exit 0
  fi
  if [[ -n "$tip" && $(git -C "$repo" rev-parse --verify "$branch") != "$tip" ]]; then
    echo "Superseded $branch at $tip before $1"
    exit 0
  fi
}
require_space() {
  local target=$1 minimum=$2 free
  free=$(df -Pk "$target" | awk 'END {print $4}')
  if (( free < minimum * 1024 )); then
    echo "Release needs at least $minimum MiB available on $target" >&2
    exit 1
  fi
}
# Use the installed launcher even for older archives and --artifact. One
# admission covers all candidate validation; promotion stays in this parent.
admitted() {
  local kind=$1 status
  shift
  # A single 60-minute FIFO wait precedes the complete 45-minute candidate.
  # Only pre-launch timeout (75) may retry; failed checks fail the release.
  if node "$releaseRoot/tools/host-resources.mjs" run --kind="$kind" --wait-ms=3600000 --timeout-ms=2700000 -- "$@" 9>&-; then
    return 0
  else
    status=$?
  fi
  if [[ "$mode" != --queued || "$status" != 75 ]]; then return "$status"; fi
  check_current "$kind"
  requeue_current
  echo "Requeued $rev waiting for host capacity before $kind"
  exit 0
}
paths=(src public index.html package.json package-lock.json tsconfig.json)
if [[ "$mode" == --queued && -n "$old" && -s "$old/build-info.json" && -f "$old/index.html" ]]; then
  live=$(node -e 'const m = require(process.argv[1]); if (m.dirty === false) process.stdout.write(m.revision)' "$old/build-info.json" || true)
  if [[ $live =~ ^[0-9a-f]{40}$ ]] &&
    git -C "$repo" diff --quiet "$live" "$rev" -- "${paths[@]}" vite.app.config.ts vite.config.js habitat-tour.html scripts/release/local; then
    advance_main
    echo "Release inputs unchanged at $rev. Keeping $live."
    exit 0
  fi
fi
echo "Preparing $branch at $rev"
require_space "$scratchRoot" 768
require_space "$releaseRoot" 512
scratch=$(mktemp -d "$scratchRoot/build.XXXXXXXX")
mkdir -p "$scratch/tmp"
export TMPDIR="$scratch/tmp" TMP="$scratch/tmp" TEMP="$scratch/tmp"
export npm_config_cache="${TERRAFORM_NPM_CACHE:-$releaseRoot/npm-cache}"
export NODE_COMPILE_CACHE="$scratch/tmp/node-compile-cache"
check_current validation
# Keep one ordinary FIFO position and one runtime budget for the entire
# candidate. FD 9 belongs only to this parent; the worker never reacquires it.
if admitted build bash "$releaseRoot/tools/validate.sh" "$releaseRoot" "$repo" "$scratch" "$tmp" \
    "$rev" "$base" "$branch" "$tip" "$mode" "${2:-}"; then
  :
else
  status=$?
  if [[ $status == 76 ]]; then check_current validation; fi
  exit "$status"
fi
check_current validation
[[ $(cat "$tmp/validated") == "$rev" ]]
cd "$scratch"
label=${rev:0:12}
if [[ "$mode" == --artifact ]]; then label=bootstrap; fi
if [[ "$mode" == --verify ]]; then echo "Verified $rev without publishing"; exit 0; fi
check_current promotion
dest="$store/$(date -u +%Y%m%dT%H%M%SZ)-$label-${tmp: -6}"
# A cross-device copy is interruptible. Stage it out of sight, then rename locally.
mv -T dist-app "$tmp/ready"
check_current activation
advance_main
check_current switch
mv -T "$tmp/ready" "$dest"
previous=$(readlink "$releaseRoot/current.previous" || true)
if [[ -n "$old" ]]; then link_release "$old" "$releaseRoot/current.previous"; fi
verify_live() {
  local url=$1 file
  for file in index.html build-info.json; do
    curl -fsS --retry 2 --max-time 10 -H 'Cache-Control: no-cache' "$url/$file" | cmp -s - "$dest/$file" || return 1
  done
}
if ! link_release "$dest" "$releaseRoot/current" ||
   ! verify_live http://127.0.0.1:14175 ||
   { [[ -n "${TERRAFORM_PLAY_URL:-}" ]] && ! verify_live "$TERRAFORM_PLAY_URL"; }; then
  if [[ -n "$old" ]]; then link_release "$old" "$releaseRoot/current"
  elif [[ -L "$releaseRoot/current" ]]; then unlink "$releaseRoot/current"; fi
  if [[ -n "$previous" ]]; then link_release "$previous" "$releaseRoot/current.previous"
  elif [[ -L "$releaseRoot/current.previous" ]]; then unlink "$releaseRoot/current.previous"; fi
  rm -r --one-file-system -- "$dest"
  echo 'Live check failed. Reverted release.' >&2
  exit 1
fi
echo "Published $dest"
prune_releases
