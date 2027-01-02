#!/usr/bin/env bash
# Install only for this user and main checkout. No system or Tailscale settings.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
cd "$repo"
[[ $(git symbolic-ref -q HEAD) == refs/heads/main ]]
if git config --get core.hooksPath >/dev/null; then echo 'Existing core.hooksPath, leaving hooks unchanged.' >&2; exit 1; fi
for hook in "$(git rev-parse --git-path hooks/post-commit)" "$(git rev-parse --git-path hooks/post-merge)"; do
  if [[ -e "$hook" ]] && ! grep -qx '# terraform-local-release' "$hook"; then
    echo "Existing $hook left in place." >&2
    exit 1
  fi
done
releaseRoot="${TERRAFORM_RELEASE_HOME:-${TERRAFORM_RELEASE_ROOT:-/mnt/sammy/Terraform-Together}}"
units="$HOME/.config/systemd/user"
mkdir -p "$releaseRoot/pending" "$releaseRoot/tools" "$releaseRoot/pwa" "$releaseRoot/npm-cache" "$units" "$(dirname "$hook")"
mkdir -p -m 700 "$releaseRoot/scratch"
printf '%s\n' "$repo" >"$releaseRoot/repo"
exec 9>"$releaseRoot/lock"
flock 9
node_modules/.bin/esbuild scripts/release/local/host.mjs --bundle --platform=node --outfile="$releaseRoot/tools/host.next"
restart=0
if ! cmp -s "$releaseRoot/tools/host.next" "$releaseRoot/tools/host.cjs"; then
  mv -T "$releaseRoot/tools/host.next" "$releaseRoot/tools/host.cjs"
  restart=1
else
  rm "$releaseRoot/tools/host.next"
fi
cp scripts/release/local/publish.sh "$releaseRoot/tools/publish.sh"
chmod 755 "$releaseRoot/tools/publish.sh" 2>/dev/null || true
cp scripts/release/local/validate.sh "$releaseRoot/tools/validate.sh"
chmod 755 "$releaseRoot/tools/validate.sh" 2>/dev/null || true
cp scripts/qa/host-resources.mjs "$releaseRoot/tools/host-resources.mjs"
cp scripts/release/local/{check.mjs,dependency-cache.cjs,integration.sh} "$releaseRoot/tools/"
ln -sfnT ../deps/node_modules "$releaseRoot/tools/node_modules"
# The deployment shell is also available to main commits predating PWA packaging.
cp -r vite.app.config.ts index.html public/{app-icon.svg,manifest.webmanifest,icons,game-sw.js} "$releaseRoot/pwa/"
sed -n '/^\/\/ Keep registration relative/,$p' src/main.ts | sed 's/import.meta.env.PROD/true/' > "$releaseRoot/pwa/game-install.js"
grep -q 'serviceWorker.register' "$releaseRoot/pwa/game-install.js"
cat >"$units/terraform-ipad.service" <<UNIT
[Unit]
Description=Terraform Together iPad host on loopback

[Service]
ExecStart=/usr/bin/node $releaseRoot/tools/host.cjs $releaseRoot/current 14175
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
UNIT
cat >"$units/terraform-publish.service" <<UNIT
[Unit]
Description=Validate and publish the latest local Terraform Together main

[Service]
Type=oneshot
ExecStart=$releaseRoot/tools/publish.sh --queued
# One FIFO wait (60min), one candidate batch (45min), then setup/cleanup.
# The guard still bounds the complete batch and cleans its owned helpers.
TimeoutStartSec=120min
Nice=10
IOSchedulingClass=idle
PrivateTmp=true
NoNewPrivileges=true
Environment=TERRAFORM_RELEASE_HOME=$releaseRoot
Environment=TERRAFORM_RELEASE_SCRATCH=$releaseRoot/scratch
Environment=TMPDIR=$releaseRoot/scratch
Environment=TMP=$releaseRoot/scratch
Environment=TEMP=$releaseRoot/scratch
Environment=npm_config_cache=$releaseRoot/npm-cache
Environment=TERRAFORM_PLAY_URL=https://ashbox.tailb01c12.ts.net:4175
UNIT
# Remove stale drop-in that pinned TMPDIR back onto /home/.local/share/terraform-ipad.
if [[ -f "$units/terraform-publish.service.d/40-build-space.conf" ]] &&
   grep -q 'terraform-ipad/scratch' "$units/terraform-publish.service.d/40-build-space.conf"; then
  rm -f "$units/terraform-publish.service.d/40-build-space.conf"
fi
cat >"$units/terraform-publish.path" <<UNIT
[Unit]
Description=Queue a local Terraform Together release after a main commit

[Path]
PathExists=$releaseRoot/request
DirectoryNotEmpty=$releaseRoot/pending

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now terraform-publish.path terraform-ipad.service
if (( restart )); then systemctl --user restart terraform-ipad.service; fi
for hook in "$(git rev-parse --git-path hooks/post-commit)" "$(git rev-parse --git-path hooks/post-merge)"; do
  cp scripts/release/local/post-commit "$hook"
  chmod 755 "$hook" 2>/dev/null || true
done
systemctl --user restart terraform-publish.path
if [[ ! -e "$releaseRoot/current/index.html" ]]; then touch "$releaseRoot/request"; fi
