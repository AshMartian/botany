#!/usr/bin/env bash
set -euo pipefail
# Executed by the user service. Never build in the live checkout or served directory.
home="${TERRAFORM_RELEASE_HOME:-/mnt/sammy/Terraform-Together}"
repo=$(cat "$home/repo")
store="$home/releases"
mkdir -p "$store" "$home/scratch" "$home/npm-cache"
exec 9>"$home/lock"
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
  current=$(readlink -f "$home/current" || true)
  previous=$(readlink -f "$home/current.previous" || true)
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
if [[ -d "$home/deps.previous" ]]; then
  if [[ -d "$home/deps" ]]; then rm -r -- "$home/deps.previous"
  else mv -T "$home/deps.previous" "$home/deps"; fi
fi
remove_staging "$home"
prune_releases
scratchRoot="${TERRAFORM_RELEASE_SCRATCH:-$home/scratch}"
if [[ ! -e "$scratchRoot" ]]; then mkdir -m 700 "$scratchRoot"; fi
if is_posix_fs "$scratchRoot"; then
  [[ -d "$scratchRoot" && -O "$scratchRoot" && ! -L "$scratchRoot" && $(stat -c %a "$scratchRoot") == 700 ]]
else
  [[ -d "$scratchRoot" && ! -L "$scratchRoot" && -w "$scratchRoot" ]]
fi
remove_staging "$scratchRoot"
tmp=$(mktemp -d "$home/build.XXXXXXXX")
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
old=$(readlink "$home/current" || true)
if [[ ${1:-} == --rollback ]]; then
  previous=$(readlink "$home/current.previous")
  test -f "$previous/index.html"
  link_release "$previous" "$home/current"
  link_release "$old" "$home/current.previous"
  echo "Restored $previous"
  exit 0
fi
mode=${1:-}
requeue_current() {
  # Never replace a newer submission that arrived while this one was waiting.
  if [[ -n "$tip" ]]; then
    local key
    key=$(printf '%s' "$branch" | git -C "$repo" hash-object --stdin)
    ln "$tmp/request" "$home/pending/$key" 2>/dev/null || test -f "$home/pending/$key"
  elif [[ ! -e "$home/request" ]]; then
    (set -o noclobber; printf '%s\n' refs/heads/main > "$home/request") || test -f "$home/request"
  fi
}
check_current() {
  [[ "$mode" == --queued ]] || return 0
  if [[ $(main_head) != "$base" || -e "$home/request" ]]; then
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
# Use the installed launcher even for older archives and --artifact. Each
# expensive phase yields the shared lane before the next one queues.
admitted() {
  local kind=$1 status
  shift
  # Keep FIFO position through a busy host queue. The one-hour service deadline
  # still bounds all waits and work. Only pre-launch timeout (75) may retry;
  # failed checks must still fail the release.
  if node "$home/tools/host-resources.mjs" run --kind="$kind" --wait-ms=900000 -- "$@"; then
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
require_space "$home" 512
scratch=$(mktemp -d "$scratchRoot/build.XXXXXXXX")
mkdir -p "$scratch/tmp"
export TMPDIR="$scratch/tmp" TMP="$scratch/tmp" TEMP="$scratch/tmp"
export npm_config_cache="${TERRAFORM_NPM_CACHE:-$home/npm-cache}"
export NODE_COMPILE_CACHE="$scratch/tmp/node-compile-cache"
cd "$scratch"
if [[ "$mode" == --artifact ]]; then
  cp -r --reflink=auto "$2" dist-app
  label=bootstrap
else
  label=${rev:0:12}
  # The full game suite imports the district builder from the QA scripts.
  for file in vite.app.config.ts vite.config.js habitat-tour.html scripts/qa; do
    if git -C "$repo" cat-file -e "$rev:$file" 2>/dev/null; then paths+=("$file"); fi
  done
  git -C "$repo" archive "$rev" "${paths[@]}" | tar xf -
  if [[ -n $(find . -type l -print -quit) ]]; then echo 'Source symlinks are not supported' >&2; exit 1; fi
  check_current installation
  deps="$home/deps"
  if node "$home/tools/dependency-cache.cjs" "$scratch" "$home/deps"; then
    echo "Reusing matching npm dependencies"
  else
    echo "Installing dependencies for the committed package and lockfile"
    install_dir="$tmp/deps"
    require_space "$home" 2048
    # Btrfs can run out of metadata before df runs out of data space.
    if [[ $(stat -f -c %T "$home") == btrfs ]] && command -v btrfs >/dev/null; then
      meta=/sys/fs/btrfs/$(findmnt -nro UUID -T "$home")/allocation/metadata
      unallocated=$(LC_ALL=C btrfs filesystem usage -b "$home" 2>/dev/null | awk '/Device unallocated:/ {print $3}' || true)
      if [[ -r "$meta/bytes_may_use" && $unallocated =~ ^[0-9]+$ ]] &&
         (( unallocated < 2147483648 && $(<"$meta/total_bytes") - $(<"$meta/bytes_used") - $(<"$meta/bytes_may_use") < 134217728 )); then
        echo 'Low Btrfs metadata. Using private temporary storage for npm ci.'
        require_space "$scratch" 2560
        install_dir="$scratch/deps"
        deps="$install_dir"
      fi
    fi
    mkdir "$install_dir"
    cp package*.json "$install_dir/"
    cd "$install_dir"
    admitted install npm ci --include=dev --ignore-scripts --no-audit --no-fund --prefer-offline
    cd "$scratch"
    node "$home/tools/dependency-cache.cjs" "$scratch" "$install_dir"
    if [[ "$install_dir" == "$tmp/deps" ]]; then
      if [[ -d "$home/deps" ]]; then mv -T "$home/deps" "$home/deps.previous"; fi
      if ! mv -T "$tmp/deps" "$home/deps"; then
        if [[ -d "$home/deps.previous" ]]; then mv -T "$home/deps.previous" "$home/deps"; fi
        exit 1
      fi
      if [[ -d "$home/deps.previous" ]]; then rm -r -- "$home/deps.previous"; fi
    fi
  fi
  ln -s "$deps/node_modules" node_modules
  # Older main revisions predate the shared app packaging. Only supply missing shell files.
  if [[ ! -f vite.app.config.ts ]]; then
    cp "$home/pwa/vite.app.config.ts" .
    if [[ -f habitat-tour.html ]]; then
      printf '%s\n' "import base from './vite.app.config';" \
        "export default {...base,build:{...base.build,rollupOptions:{input:['index.html','habitat-tour.html']}}};" > legacy.config.ts
    fi
  fi
  config=vite.app.config.ts
  if [[ -f legacy.config.ts ]]; then config=legacy.config.ts; fi
  if ! grep -q 'apple-touch-icon' index.html; then
    cp "$home/pwa/index.html" index.html
    cp -rn "$home/pwa/icons" "$home/pwa/manifest.webmanifest" "$home/pwa/app-icon.svg" public/
  fi
  if [[ ! -f public/game-sw.js ]]; then
    cp "$home/pwa/game-sw.js" public/
    cat "$home/pwa/game-install.js" >> src/main.ts
  fi
  # Run against the exact archive, with no access to uncommitted dependencies.
  check_current validation
  admitted types node_modules/.bin/tsc --noEmit --project tsconfig.json
  check_current tests
  checks=()
  for test in components/{WorksiteMaterials,WorksiteRecipe,ReleaseNotice} input/WorldActions features/{Worksite,MaterialAccess,ConstructionSupply,DirectConstructionPersistence}; do
    if [[ -f "src/tests/$test.spec.ts" ]]; then checks+=("src/tests/$test.spec.ts"); fi
  done
  if [[ -n "$tip" ]]; then
    admitted test node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 src/tests
  elif (( ${#checks[@]} )); then
    admitted test node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 "${checks[@]}"
  fi
  check_current compilation
  TERRAFORM_ARCHIVE_REV="$rev" GITHUB_SHA="$rev" admitted build node_modules/.bin/vite build --config "$config"
  node -e 'const info = require("./dist-app/build-info.json");
    if (info.revision !== process.argv[1] || info.version !== require("./package.json").version)
      throw Error("Release identity mismatch")' "$rev"
fi
check_current packaging
test -f dist-app/index.html
test -f dist-app/resources/graphics/levels.json
test -f dist-app/game-sw.js
test -z "$(find dist-app -type l -print -quit)"
find dist-app/assets -type f \( -name '*.js' -o -name '*.css' \) -size +4k -exec gzip -k -5 '{}' +
# Run the very same server used by the permanent loopback listener.
node "$home/tools/host.cjs" "$scratch/dist-app" 14176 &
pid=$!
for _ in {1..50}; do
  kill -0 "$pid"
  if curl -fs http://127.0.0.1:14176/index.html | cmp -s - dist-app/index.html; then break; fi
  sleep .1
done
kill -0 "$pid"
curl -fsS http://127.0.0.1:14176/index.html | cmp - dist-app/index.html
check="$home/tools/check.mjs"
if [[ -d node_modules ]]; then
  cp "$check" "$scratch/check.mjs"
  check="$scratch/check.mjs"
fi
admitted browser timeout 120 node "$check" http://127.0.0.1:14176/
kill "$pid"
wait "$pid" || true
pid=''
if [[ "$mode" == --verify ]]; then echo "Verified $rev without publishing"; exit 0; fi
check_current promotion
dest="$store/$(date -u +%Y%m%dT%H%M%SZ)-$label-${tmp: -6}"
# A cross-device copy is interruptible. Stage it out of sight, then rename locally.
mv -T dist-app "$tmp/ready"
check_current activation
advance_main
check_current switch
mv -T "$tmp/ready" "$dest"
previous=$(readlink "$home/current.previous" || true)
if [[ -n "$old" ]]; then link_release "$old" "$home/current.previous"; fi
verify_live() {
  local url=$1 file
  for file in index.html build-info.json; do
    curl -fsS --retry 2 --max-time 10 -H 'Cache-Control: no-cache' "$url/$file" | cmp -s - "$dest/$file" || return 1
  done
}
if ! link_release "$dest" "$home/current" ||
   ! verify_live http://127.0.0.1:14175 ||
   { [[ -n "${TERRAFORM_PLAY_URL:-}" ]] && ! verify_live "$TERRAFORM_PLAY_URL"; }; then
  if [[ -n "$old" ]]; then link_release "$old" "$home/current"
  elif [[ -L "$home/current" ]]; then unlink "$home/current"; fi
  if [[ -n "$previous" ]]; then link_release "$previous" "$home/current.previous"
  elif [[ -L "$home/current.previous" ]]; then unlink "$home/current.previous"; fi
  rm -r --one-file-system -- "$dest"
  echo 'Live check failed. Reverted release.' >&2
  exit 1
fi
echo "Published $dest"
prune_releases
