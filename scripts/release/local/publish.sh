#!/usr/bin/env bash
set -euo pipefail
# Executed by the user service. Never build in the live checkout or served directory.
home="$HOME/.local/share/terraform-ipad"
repo=$(cat "$home/repo")
store="$home/releases"
mkdir -p "$store"
exec 9>"$home/lock"
flock 9
# Only this publisher uses these names. All cleanup and promotion share the lock.
prune_releases() {
  local current previous dir
  current=$(readlink -f "$home/current" || true)
  previous=$(readlink -f "$home/current.previous" || true)
  [[ -f "$current/index.html" && ! -L "$store" ]] || return 0
  for dir in "$store"/*; do
    [[ -d "$dir" && ! -L "$dir" && -O "$dir" ]] || continue
    [[ ${dir##*/} =~ ^[0-9]{8}T[0-9]{6}Z-(bootstrap|[a-f0-9]{12})-[a-zA-Z0-9]{6}$ ]] || continue
    [[ ! "$dir" -ef "$current" && ! "$dir" -ef "$previous" ]] || continue
    rm -r --one-file-system -- "$dir"
  done
}
remove_staging() {
  local dir
  for dir in "$1"/build.????????; do
    [[ -d "$dir" && -O "$dir" && ! -L "$dir" && ${dir##*/} =~ ^build\.[a-zA-Z0-9]{8}$ ]] || continue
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
scratchRoot="${TMPDIR:-/tmp}/terraform-release.$UID.$(stat -c %i "$home")"
if [[ ! -e "$scratchRoot" ]]; then mkdir -m 700 "$scratchRoot"; fi
[[ -d "$scratchRoot" && -O "$scratchRoot" && ! -L "$scratchRoot" && $(stat -c %a "$scratchRoot") == 700 ]]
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
branch=refs/heads/main
if [[ ${1:-} == --queued ]]; then
  sleep 5
  # Claim atomically. A commit arriving during the build leaves its own request.
  mv "$home/request" "$tmp/request" || exit 0
  branch=$(cat "$tmp/request")
  case "$branch" in
    '') branch=refs/heads/main ;;
    refs/heads/main|refs/heads/ipad-release) ;;
    *) echo "Invalid release branch" >&2; exit 1 ;;
  esac
fi
head_commit() { git -C "$repo" rev-parse --verify "$branch"; }
rev=$(head_commit)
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
check_current() {
  [[ "$mode" == --queued ]] || return 0
  if [[ -e "$home/request" || $(head_commit) != "$rev" ]]; then
    echo "Superseded $rev before $1"
    if [[ ! -e "$home/request" ]]; then
      (set -o noclobber; printf '%s\n' "$branch" > "$home/request") || true
    fi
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
paths=(src public index.html package.json package-lock.json tsconfig.json)
if [[ "$mode" == --queued && -n "$old" && -s "$old/build-info.json" && -f "$old/index.html" ]]; then
  live=$(node -e 'const m = require(process.argv[1]); if (m.dirty === false) process.stdout.write(m.revision)' "$old/build-info.json" || true)
  if [[ $live =~ ^[0-9a-f]{40}$ ]] &&
    git -C "$repo" diff --quiet "$live" "$rev" -- "${paths[@]}" vite.app.config.ts vite.config.js habitat-tour.html scripts/release/local; then
    echo "Release inputs unchanged at $rev. Keeping $live."
    exit 0
  fi
fi
echo "Preparing $branch at $rev"
require_space "$scratchRoot" 768
require_space "$home" 512
scratch=$(mktemp -d "$scratchRoot/build.XXXXXXXX")
cd "$scratch"
if [[ "$mode" == --artifact ]]; then
  cp -a --reflink=auto "$2" dist-app
  label=bootstrap
else
  label=${rev:0:12}
  for file in vite.app.config.ts vite.config.js habitat-tour.html; do
    if git -C "$repo" cat-file -e "$rev:$file" 2>/dev/null; then paths+=("$file"); fi
  done
  git -C "$repo" archive "$rev" "${paths[@]}" | tar xf -
  if [[ -n $(find . -type l -print -quit) ]]; then echo 'Source symlinks are not supported' >&2; exit 1; fi
  check_current installation
  if node "$home/tools/dependency-cache.cjs" "$scratch" "$home/deps"; then
    echo "Reusing matching npm dependencies"
  else
    echo "Installing dependencies for the committed package and lockfile"
    require_space "$home" 2048
    # Btrfs can run out of metadata before df runs out of data space.
    if [[ $(stat -f -c %T "$home") == btrfs ]] && command -v btrfs >/dev/null; then
      meta=/sys/fs/btrfs/$(findmnt -nro UUID -T "$home")/allocation/metadata
      unallocated=$(LC_ALL=C btrfs filesystem usage -b "$home" 2>/dev/null | awk '/Device unallocated:/ {print $3}' || true)
      if [[ -r "$meta/bytes_may_use" && $unallocated =~ ^[0-9]+$ ]] &&
         (( unallocated < 2147483648 && $(<"$meta/total_bytes") - $(<"$meta/bytes_used") - $(<"$meta/bytes_may_use") < 134217728 )); then
        echo 'Insufficient Btrfs metadata headroom for npm ci. Keeping installed dependencies.' >&2
        exit 1
      fi
    fi
    mkdir "$tmp/deps"
    cp package*.json "$tmp/deps/"
    (cd "$tmp/deps" && npm ci --include=dev --ignore-scripts --no-audit --no-fund --prefer-offline)
    node "$home/tools/dependency-cache.cjs" "$scratch" "$tmp/deps"
    if [[ -d "$home/deps" ]]; then mv -T "$home/deps" "$home/deps.previous"; fi
    if ! mv -T "$tmp/deps" "$home/deps"; then
      if [[ -d "$home/deps.previous" ]]; then mv -T "$home/deps.previous" "$home/deps"; fi
      exit 1
    fi
    if [[ -d "$home/deps.previous" ]]; then rm -r -- "$home/deps.previous"; fi
  fi
  ln -s "$home/deps/node_modules" node_modules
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
  node_modules/.bin/tsc --noEmit --project tsconfig.json
  checks=()
  for test in components/{WorksiteMaterials,WorksiteRecipe,ReleaseNotice} input/WorldActions features/{Worksite,MaterialAccess,ConstructionSupply,DirectConstructionPersistence}; do
    if [[ -f "src/tests/$test.spec.ts" ]]; then checks+=("src/tests/$test.spec.ts"); fi
  done
  if (( ${#checks[@]} )); then
    node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 "${checks[@]}"
  fi
  check_current compilation
  TERRAFORM_ARCHIVE_REV="$rev" GITHUB_SHA="$rev" node_modules/.bin/vite build --config "$config"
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
timeout 120 node "$home/tools/check.mjs" http://127.0.0.1:14176/
kill "$pid"
wait "$pid" || true
pid=''
if [[ "$mode" == --verify ]]; then echo "Verified $rev without publishing"; exit 0; fi
check_current promotion
dest="$store/$(date -u +%Y%m%dT%H%M%SZ)-$label-${tmp: -6}"
# A cross-device copy is interruptible. Stage it out of sight, then rename locally.
mv -T dist-app "$tmp/ready"
check_current activation
mv -T "$tmp/ready" "$dest"
previous=$(readlink "$home/current.previous" || true)
if [[ -n "$old" ]]; then link_release "$old" "$home/current.previous"; fi
if ! link_release "$dest" "$home/current" ||
   ! curl -fsS --max-time 10 http://127.0.0.1:14175/index.html | cmp -s - "$dest/index.html" ||
   ! curl -fsS --max-time 10 http://127.0.0.1:14175/build-info.json | cmp -s - "$dest/build-info.json"; then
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
