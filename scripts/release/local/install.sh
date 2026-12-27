#!/usr/bin/env bash
# Install only for this user and main checkout. No system or Tailscale settings.
set -euo pipefail
repo=$(git rev-parse --show-toplevel)
cd "$repo"
[[ $(git symbolic-ref -q HEAD) == refs/heads/main ]]
if git config --get core.hooksPath >/dev/null; then echo 'Existing core.hooksPath, leaving hooks unchanged.' >&2; exit 1; fi
hook=$(git rev-parse --git-path hooks/post-commit)
if [[ -e "$hook" ]] && ! grep -qx '# terraform-local-release' "$hook"; then
  echo "Existing $hook left in place." >&2
  exit 1
fi
home="$HOME/.local/share/terraform-ipad"
units="$HOME/.config/systemd/user"
mkdir -p "$home/tools" "$home/pwa" "$units" "$(dirname "$hook")"
printf '%s\n' "$repo" >"$home/repo"
node_modules/.bin/esbuild scripts/release/local/host.mjs --bundle --platform=node --outfile="$home/tools/host.cjs"
install -m755 scripts/release/local/publish.sh "$home/tools/"
cp scripts/release/local/{check.mjs,dependency-cache.cjs} "$home/tools/"
ln -sfnT ../deps/node_modules "$home/tools/node_modules"
# The deployment shell is also available to main commits predating PWA packaging.
cp -r vite.app.config.ts index.html public/{app-icon.svg,manifest.webmanifest,icons,game-sw.js} "$home/pwa/"
sed -n '/^\/\/ Keep registration relative/,$p' src/main.ts | sed 's/import.meta.env.PROD/true/' > "$home/pwa/game-install.js"
grep -q 'serviceWorker.register' "$home/pwa/game-install.js"
cat >"$units/terraform-ipad.service" <<'UNIT'
[Unit]
Description=Terraform Together iPad host on loopback

[Service]
ExecStart=/usr/bin/node %h/.local/share/terraform-ipad/tools/host.cjs %h/.local/share/terraform-ipad/current 14175
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=default.target
UNIT
cat >"$units/terraform-publish.service" <<'UNIT'
[Unit]
Description=Validate and publish the latest local Terraform Together main

[Service]
Type=oneshot
ExecStart=%h/.local/share/terraform-ipad/tools/publish.sh --queued
TimeoutStartSec=20min
Nice=10
IOSchedulingClass=idle
PrivateTmp=true
NoNewPrivileges=true
UNIT
cat >"$units/terraform-publish.path" <<'UNIT'
[Unit]
Description=Queue a local Terraform Together release after a main commit

[Path]
PathExists=%h/.local/share/terraform-ipad/request

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now terraform-publish.path terraform-ipad.service
systemctl --user restart terraform-ipad.service
install -m755 scripts/release/local/post-commit "$hook"
if [[ ! -e "$home/current/index.html" ]]; then touch "$home/request"; fi
