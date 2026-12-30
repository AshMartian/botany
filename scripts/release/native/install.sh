#!/bin/sh
# Per-user AppImage install. No sudo, package database changes or save deletion.
set -eu
umask 077
base=${TERRAFORM_NATIVE_URL:-https://ashbox.tailb01c12.ts.net:4175/native}
base=${base%/}
case "$base" in
  https://*) proto='=https' ;;
  http://127.0.0.1:*|http://localhost:*)
    test "${TERRAFORM_INSTALL_TEST:-}" = 1 || { echo 'HTTPS is required.' >&2; exit 1; }
    proto='=http' ;;
  *) echo 'HTTPS is required.' >&2; exit 1 ;;
esac
test "$(id -u)" -ne 0 || { echo 'Run this installer as your normal desktop user.' >&2; exit 1; }
case "$(uname -m)" in x86_64|amd64) arch=x86_64 ;; aarch64|arm64) arch=aarch64 ;; *) echo 'Unsupported CPU architecture.' >&2; exit 1 ;; esac
data=${XDG_DATA_HOME:-$HOME/.local/share}
bin=${XDG_BIN_HOME:-$HOME/.local/bin}
appdir=$data/terraform-together/native
tmp=$(mktemp -d "${TMPDIR:-/tmp}/terraform-install.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT HUP INT TERM
download() {
  download_url=$1
  download_output=$2
  shift 2
  if download_status=$(curl --fail --silent --show-error --location --proto "$proto" "$@" --write-out '%{http_code}' "$download_url" --output "$download_output"); then return; fi
  printf 'Download failed (HTTP %s): %s\n' "${download_status:-000}" "$download_url" >&2
  if test "$download_status" = 404 && test "$download_url" = "$base/latest-$arch.txt"; then
    printf 'No native Linux release has been published for %s yet.\n' "$arch" >&2
  fi
  exit 1
}
download "$base/latest-$arch.txt" "$tmp/manifest" --max-filesize 1024
version=$(sed -n '1p' "$tmp/manifest")
sha=$(sed -n '2p' "$tmp/manifest")
iconsha=$(sed -n '3p' "$tmp/manifest")
case "$version" in ''|*[!0-9A-Za-z._-]*) echo 'Invalid release version.' >&2; exit 1 ;; esac
test "${#sha}" -eq 64 && test "${#iconsha}" -eq 64 || { echo 'Invalid release checksums.' >&2; exit 1; }
case "$sha$iconsha" in *[!0-9a-f]*) echo 'Invalid release checksums.' >&2; exit 1 ;; esac
download "$base/releases/$version/$arch/TerraformTogether.AppImage" "$tmp/TerraformTogether.AppImage"
download "$base/icon.png" "$tmp/icon.png"
printf '%s  %s\n' "$sha" "$tmp/TerraformTogether.AppImage" "$iconsha" "$tmp/icon.png" | sha256sum --check --status
if test -e "$bin/terraform-together" || test -L "$bin/terraform-together"; then
  test "$(readlink "$bin/terraform-together" || true)" = "$appdir/launch" || { echo 'An unrelated terraform-together command already exists; leaving it untouched.' >&2; exit 1; }
fi
if test -f "$data/applications/terraform-together.desktop"; then
  grep -qx 'X-TerraformTogether=true' "$data/applications/terraform-together.desktop" || { echo 'An unrelated desktop entry already exists; leaving it untouched.' >&2; exit 1; }
fi
if test -d "$appdir" && test ! -f "$appdir/.terraform-together-native" && test -n "$(ls -A "$appdir")"; then
  echo 'The native app directory contains unmanaged files; leaving it untouched.' >&2; exit 1
fi
mkdir -p "$appdir" "$data/applications" "$bin"
touch "$appdir/.terraform-together-native"
if test -f "$appdir/TerraformTogether.AppImage"; then cp -p "$appdir/TerraformTogether.AppImage" "$appdir/TerraformTogether.previous.AppImage"; fi
install -m 755 "$tmp/TerraformTogether.AppImage" "$appdir/TerraformTogether.AppImage.next"
mv -f "$appdir/TerraformTogether.AppImage.next" "$appdir/TerraformTogether.AppImage"
install -m 644 "$tmp/icon.png" "$appdir/icon.png"
cat > "$appdir/launch" <<'LAUNCH'
#!/bin/sh
set -eu
cd "$(dirname "$(readlink -f "$0")")"
# This installer already owns desktop integration and the stable update path.
export APPIMAGELAUNCHER_DISABLE=1
if test "${TERRAFORM_WEBKIT_SHM:-}" = 1; then export WEBKIT_DMABUF_RENDERER_FORCE_SHM=1; fi
# Works without a FUSE mount; the original AppImage stays writable for updates.
exec ./TerraformTogether.AppImage --appimage-extract-and-run "$@"
LAUNCH
chmod 755 "$appdir/launch"
ln -sfn "$appdir/launch" "$bin/terraform-together"
# Escape quoted Desktop Entry paths, including homes containing spaces.
desktop_app=$(printf '%s' "$appdir/launch" | sed 's/\\/\\\\/g; s/"/\\"/g; s/`/\\`/g; s/\$/\\$/g')
cat > "$data/applications/terraform-together.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Terraform Together
Comment=Build a living colony on Mars
Exec="$desktop_app"
Icon=$appdir/icon.png
Terminal=false
Categories=Game;Simulation;
StartupWMClass=com.ashmartian.terraformtogether
X-TerraformTogether=true
DESKTOP
chmod 644 "$data/applications/terraform-together.desktop"
if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$data/applications" || true; fi
printf 'Installed Terraform Together %s for %s. Open it from your application menu.\n' "$version" "$arch"
