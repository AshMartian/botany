#!/usr/bin/env bash
set -euo pipefail
# Executed by the user service. Never build in the live checkout or served directory.
home="$HOME/.local/share/terraform-ipad"
repo=$(cat "$home/repo")
store="$home/releases"
mkdir -p "$store"
exec 9>"$home/lock"
flock 9
tmp=$(mktemp -d "$home/build.XXXXXXXX")
# Keep the archive, generated modules, and test output in private temporary
# storage. Only the installed dependency cache and accepted releases persist.
scratch=$(mktemp -d "${TMPDIR:-/tmp}/terraform-app.XXXXXXXX")
pid=''
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  rm -rf "$scratch" "$tmp"
}
trap cleanup EXIT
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
link_release() { ln -s "$1" "$tmp/switch"; mv -Tf "$tmp/switch" "$2"; }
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
echo "Preparing $branch at $rev"
cd "$scratch"
if [[ ${1:-} == --artifact ]]; then
  # Explicit bootstrap of an already compiled app before the first main release.
  cp -a --reflink=auto "$2" dist-app
  label=bootstrap
else
  label=${rev:0:12}
  paths=(src public index.html package.json package-lock.json tsconfig.json)
  for file in vite.app.config.ts vite.config.js habitat-tour.html; do
    if git -C "$repo" cat-file -e "$rev:$file" 2>/dev/null; then paths+=("$file"); fi
  done
  git -C "$repo" archive "$rev" "${paths[@]}" | tar xf -
  if [[ -n $(find . -type l -print -quit) ]]; then echo 'Source symlinks are not supported' >&2; exit 1; fi
  if node "$home/tools/dependency-cache.cjs" "$scratch" "$home/deps"; then
    echo "Reusing matching npm dependencies"
  else
    echo "Installing dependencies for the committed package and lockfile"
    mkdir "$tmp/deps"
    cp package*.json "$tmp/deps/"
    (cd "$tmp/deps" && npm ci --include=dev --ignore-scripts --no-audit --no-fund --prefer-offline)
    rm -rf "$home/deps"
    mv "$tmp/deps" "$home/deps"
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
  node_modules/.bin/tsc --noEmit --project tsconfig.json
  checks=()
  for test in components/{WorksiteMaterials,WorksiteRecipe,ReleaseNotice} input/WorldActions features/{Worksite,MaterialAccess,ConstructionSupply,DirectConstructionPersistence}; do
    if [[ -f "src/tests/$test.spec.ts" ]]; then checks+=("src/tests/$test.spec.ts"); fi
  done
  if (( ${#checks[@]} )); then
    node_modules/.bin/vitest run --minWorkers=1 --maxWorkers=2 "${checks[@]}"
  fi
  TERRAFORM_ARCHIVE_REV="$rev" GITHUB_SHA="$rev" node_modules/.bin/vite build --config "$config"
  node -e 'const info = require("./dist-app/build-info.json");
    if (info.revision !== process.argv[1] || info.version !== require("./package.json").version)
      throw Error("Release identity mismatch")' "$rev"
fi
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
if [[ $(head_commit) != "$rev" || ( "$mode" == --queued && -f "$home/request" ) ]]; then
  echo 'Newer release request arrived. Discarding this candidate.'
  if [[ ! -f "$home/request" ]]; then
    (set -o noclobber; printf '%s\n' "$branch" > "$home/request") || true
  fi
  exit 0
fi
dest="$store/$(date -u +%Y%m%dT%H%M%SZ)-$label-${tmp: -6}"
mv dist-app "$dest"
if [[ -n "$old" ]]; then link_release "$old" "$home/current.previous"; fi
link_release "$dest" "$home/current"
if ! curl -fsS --max-time 10 http://127.0.0.1:14175/index.html | cmp -s - "$dest/index.html" ||
   ! curl -fsS --max-time 10 http://127.0.0.1:14175/build-info.json | cmp -s - "$dest/build-info.json"; then
  if [[ -n "$old" ]]; then link_release "$old" "$home/current"; fi
  echo 'Live check failed. Reverted release.' >&2
  exit 1
fi
echo "Published $dest"
# Only prune complete publisher-owned snapshots. Never prune other game channels.
for dir in "$store"/????????T??????Z-*-??????; do
  [[ -d "$dir" && "$dir" != "$dest" && "$dir" != "$old" ]] || continue
  rm -rf "$dir"
done
