#!/usr/bin/env bash
# Internal candidate worker. The parent owns the publish lock and promotion.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
guard="$tools/host-resources.mjs"
if [[ ! -f "$guard" ]]; then guard="$tools/../../qa/host-resources.mjs"; fi
# Reject direct/unadmitted entry before reading inputs, touching caches or ports.
node --input-type=module - "$guard" <<'JS'
import { pathToFileURL } from 'node:url';
const { assertQaAdmission } = await import(pathToFileURL(process.argv[2]));
assertQaAdmission();
JS
[[ $# == 10 ]] || { echo 'Invalid candidate validation arguments' >&2; exit 2; }
releaseRoot=$1 repo=$2 scratch=$3 tmp=$4 rev=$5 base=$6 branch=$7 tip=$8 mode=$9 artifact=${10}
[[ $rev =~ ^[a-f0-9]{40}$ && $base =~ ^[a-f0-9]{40}$ ]]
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
is_safe_dir "$scratch" && is_safe_dir "$tmp"
# No flock or main integration here: the supervising publisher already owns it.
source "$tools/integration.sh"
check_current() {
  [[ "$mode" == --queued ]] || return 0
  if [[ $(main_head) != "$base" || -e "$releaseRoot/request" ]] ||
     [[ -n "$tip" && $(git -C "$repo" rev-parse --verify "$branch") != "$tip" ]]; then
    echo "Superseded $rev before $1"
    # The parent rechecks/requeues after the scope has cleaned up.
    exit 76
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
pid=''
cleanup() {
  if [[ -n "$pid" ]]; then
    kill "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
}
trap cleanup EXIT
trap 'exit 143' TERM
trap 'exit 130' INT
paths=(src public index.html package.json package-lock.json tsconfig.json)
check_current export
cd "$scratch"
if [[ "$mode" == --artifact ]]; then
  cp -r --reflink=auto "$artifact" dist-app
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
  deps="$releaseRoot/deps"
  if node "$releaseRoot/tools/dependency-cache.cjs" "$scratch" "$releaseRoot/deps"; then
    echo "Reusing matching npm dependencies"
  else
    echo "Installing dependencies for the committed package and lockfile"
    install_dir="$tmp/deps"
    require_space "$releaseRoot" 2048
    # Btrfs can run out of metadata before df runs out of data space.
    if [[ $(stat -f -c %T "$releaseRoot") == btrfs ]] && command -v btrfs >/dev/null; then
      meta=/sys/fs/btrfs/$(findmnt -nro UUID -T "$releaseRoot")/allocation/metadata
      unallocated=$(LC_ALL=C btrfs filesystem usage -b "$releaseRoot" 2>/dev/null | awk '/Device unallocated:/ {print $3}' || true)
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
    npm ci --include=dev --ignore-scripts --no-audit --no-fund --prefer-offline
    cd "$scratch"
    node "$releaseRoot/tools/dependency-cache.cjs" "$scratch" "$install_dir"
    if [[ "$install_dir" == "$tmp/deps" ]]; then
      if [[ -d "$releaseRoot/deps" ]]; then mv -T "$releaseRoot/deps" "$releaseRoot/deps.previous"; fi
      if ! mv -T "$tmp/deps" "$releaseRoot/deps"; then
        if [[ -d "$releaseRoot/deps.previous" ]]; then mv -T "$releaseRoot/deps.previous" "$releaseRoot/deps"; fi
        exit 1
      fi
      if [[ -d "$releaseRoot/deps.previous" ]]; then rm -r -- "$releaseRoot/deps.previous"; fi
    fi
  fi
  ln -s "$deps/node_modules" node_modules
  # Older main revisions predate the shared app packaging. Only supply missing shell files.
  if [[ ! -f vite.app.config.ts ]]; then
    cp "$releaseRoot/pwa/vite.app.config.ts" .
    if [[ -f habitat-tour.html ]]; then
      printf '%s\n' "import base from './vite.app.config';" \
        "export default {...base,build:{...base.build,rollupOptions:{input:['index.html','habitat-tour.html']}}};" > legacy.config.ts
    fi
  fi
  config=vite.app.config.ts
  if [[ -f legacy.config.ts ]]; then config=legacy.config.ts; fi
  if ! grep -q 'apple-touch-icon' index.html; then
    cp "$releaseRoot/pwa/index.html" index.html
    cp -rn "$releaseRoot/pwa/icons" "$releaseRoot/pwa/manifest.webmanifest" "$releaseRoot/pwa/app-icon.svg" public/
  fi
  if [[ ! -f public/game-sw.js ]]; then
    cp "$releaseRoot/pwa/game-sw.js" public/
    cat "$releaseRoot/pwa/game-install.js" >> src/main.ts
  fi
  # Run against the exact archive, with no access to uncommitted dependencies.
  check_current validation
  node_modules/.bin/tsc --noEmit --project tsconfig.json
  check_current tests
  checks=()
  for test in components/{WorksiteMaterials,WorksiteRecipe,ReleaseNotice} input/WorldActions features/{Worksite,MaterialAccess,ConstructionSupply,DirectConstructionPersistence}; do
    if [[ -f "src/tests/$test.spec.ts" ]]; then checks+=("src/tests/$test.spec.ts"); fi
  done
  if [[ -n "$tip" ]]; then
    node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 src/tests
  elif (( ${#checks[@]} )); then
    node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 "${checks[@]}"
  fi
  check_current compilation
  TERRAFORM_ARCHIVE_REV="$rev" GITHUB_SHA="$rev" NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--max-old-space-size=4096" node_modules/.bin/vite build --config "$config"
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
node "$releaseRoot/tools/host.cjs" "$scratch/dist-app" 14176 &
pid=$!
for _ in {1..50}; do
  kill -0 "$pid"
  if curl -fs http://127.0.0.1:14176/index.html | cmp -s - dist-app/index.html; then break; fi
  sleep .1
done
kill -0 "$pid"
curl -fsS http://127.0.0.1:14176/index.html | cmp - dist-app/index.html
check="$releaseRoot/tools/check.mjs"
if [[ -d node_modules ]]; then
  cp "$check" "$scratch/check.mjs"
  check="$scratch/check.mjs"
fi
# Reuse the authenticated batch lease; browser-kind adds session-bus isolation.
node "$guard" run --kind=browser -- timeout 120 node "$check" http://127.0.0.1:14176/
kill "$pid"
wait "$pid" || true
pid=''
printf '%s\n' "$rev" > "$tmp/validated"
