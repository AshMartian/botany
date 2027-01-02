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
home="${TERRAFORM_RELEASE_HOME:-/mnt/sammy/Terraform-Together}"
units="$HOME/.config/systemd/user"
mkdir -p "$home/pending" "$home/tools" "$home/pwa" "$home/scratch" "$home/npm-cache" "$units" "$(dirname "$hook")"
printf '%s\n' "$repo" >"$home/repo"
exec 9>"$home/lock"
flock 9
node_modules/.bin/esbuild scripts/release/local/host.mjs --bundle --platform=node --outfile="$home/tools/host.next"
restart=0
if ! cmp -s "$home/tools/host.next" "$home/tools/host.cjs"; then
  mv -T "$home/tools/host.next" "$home/tools/host.cjs"
  restart=1
else
  rm "$home/tools/host.next"
fi
cp scripts/release/local/publish.sh "$home/tools/publish.sh"
chmod 755 "$home/tools/publish.sh" 2>/dev/null || true
cp scripts/qa/host-resources.mjs "$home/tools/host-resources.mjs"
cp scripts/release/local/{check.mjs,dependency-cache.cjs,integration.sh} "$home/tools/"
ln -sfnT ../deps/node_modules "$home/tools/node_modules"
# The deployment shell is also available to main commits predating PWA packaging.
cp -r vite.app.config.ts index.html public/{app-icon.svg,manifest.webmanifest,icons,game-sw.js} "$home/pwa/"
sed -n '/^\/\/ Keep registration relative/,$p' src/main.ts | sed 's/import.meta.env.PROD/true/' > "$home/pwa/game-install.js"
grep -q 'serviceWorker.register' "$home/pwa/game-install.js"
cat >"$units/terraform-ipad.service" <<UNIT
[Unit]
Description=Terraform Together iPad host on loopback

[Service]
ExecStart=/usr/bin/node $home/tools/host.cjs $home/current 14175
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
ExecStart=$home/tools/publish.sh --queued
# Outer supervisor budget for the full guarded validation under host load.
# Individual checks and their deadlines remain in publish.sh and the test runner.
TimeoutStartSec=60min
Nice=10
IOSchedulingClass=idle
PrivateTmp=true
NoNewPrivileges=true
Environment=TERRAFORM_RELEASE_HOME=$home
Environment=TERRAFORM_RELEASE_SCRATCH=$home/scratch
Environment=TMPDIR=$home/scratch
Environment=TMP=$home/scratch
Environment=TEMP=$home/scratch
Environment=npm_config_cache=$home/npm-cache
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
PathExists=$home/request
DirectoryNotEmpty=$home/pending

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
if [[ ! -e "$home/current/index.html" ]]; then touch "$home/request"; fi
