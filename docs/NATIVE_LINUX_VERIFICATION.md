# Native Linux verification and private delivery

The Linux client embeds the same `dist-app` BabylonJS WebGL application as the web release. Tauri supplies a WebKitGTK host, not a native Babylon renderer. A smaller host does not establish faster rendering. WebGPU needs separate runtime qualification; these measurements exercise WebGL.

Use an Ubuntu 22.04 build environment for the x86_64 baseline, frozen npm/Rust lockfiles and the pinned Rust toolchain. Build web assets once, then package those exact assets. The direct AppImage enables the official Tauri updater explicitly. Default/store/mobile builds leave the `direct-updater` feature disabled; store-owned clients must use their store's delivery channel.

```sh
npm ci
npm run check:types
npm run test:native:delivery
npx vitest run src/tests/components/ReleaseNotice.spec.ts src/tests/components/NativeReleaseNotice.spec.ts src/tests/components/NativeResume.spec.ts
npm run build:app
# Supply TAURI_SIGNING_PRIVATE_KEY as a protected file path, outside the checkout.
# Set TAURI_SIGNING_PRIVATE_KEY_PASSWORD from secure storage if the key is encrypted.
npm run native:build:linux:direct -- --ci --config src-tauri/tauri.ci.conf.json -- --locked
```

The signing public key and HTTPS endpoint are in `src-tauri/tauri.direct.conf.json`. The private key is never a repository file or public download. Ashbox keeps its local key under `~/.local/share/terraform-native/keys/` with a private directory and mode 0600 key. Back up that key securely before relying on this update channel: installed clients trust its public key.

The verified draft produced a signed x86_64 AppImage of 196.48 MiB. The real AppImage and raw ELF both restored the six-building fixture and rendered a game canvas on Ashbox. An Arch container with GTK3/Mesa launched the client to its version command. Three delivery integration tests, eleven update/resume component tests and three rendered desktop/touch cases passed. The AppImage update test rejected a cryptographically tampered signature, replaced the installed file with the exact signed release bytes, and retained localStorage/IndexedDB after reopening. Evidence is in ignored `benchmark-results/native-update-final`, `benchmark-results/native-appimage-final-verify` and `test-results/native-updates-final`.

Those initial verification artifacts embed a draft/dirty build identity and remain test evidence. Published 0.0.2 artifacts were subsequently rebuilt from validated clean local main `31c7a3929593a6f609677b843180bd68d7b00759`. Both CPU architectures are now available through the production HTTPS feed. Physical Arch gameplay remains a device check, and locked-desktop performance samples are not valid speed evidence.

## Installation on a client

The active private delivery URL is `https://ashbox.tailb01c12.ts.net:4175/native/`. Both machines need access to the tailnet. The directory itself has no index; use `install.sh` or `latest.json` under that path. Host changes and signed artifacts have been integrated and published from local main.

Download and run the installer as the normal desktop user:

```sh
curl --fail --show-error --location --proto '=https' \
  https://ashbox.tailb01c12.ts.net:4175/native/install.sh \
  -o /tmp/terraform-together-install.sh
sh /tmp/terraform-together-install.sh
```

The installer detects x86_64 or aarch64 and requires a published artifact for that architecture. The CPU architecture is independent of the Linux distribution: `aarch64` and `arm64` select the ARM64 release; `x86_64` and `amd64` select the Intel/AMD release. A missing architecture prints its name and failing download URL before changing an existing installation. It checks SHA-256 values supplied over HTTPS, installs into `~/.local/share/terraform-together/native`, adds an application-menu entry and a `~/.local/bin/terraform-together` command. No sudo or package database changes are needed. `--appimage-extract-and-run` avoids a FUSE requirement. AppImageLauncher integration prompts are disabled for this managed launch so the stable update path stays in place. GTK/fontconfig and graphics drivers are still desktop prerequisites; a minimal headless Arch base image is not a full desktop environment.

Start it from the application menu or `~/.local/bin/terraform-together`. The launcher resolves its symlink before locating the AppImage. To try the documented WebKit/NVIDIA shared-memory workaround for this process only:

```sh
TERRAFORM_WEBKIT_SHM=1 ~/.local/bin/terraform-together
```

That workaround changes the rendering path and must be disclosed in performance results. It is not forced in the application.

## Updates and publication

While playing, the client checks for updates on mission entry, every visible minute, focus and reconnect. It offers one Update command outside menus, placement and performance recording. Update checkpoints the current position and colony, downloads and verifies the signed artifact through the official updater, checkpoints again, and requests restart. Failure leaves the session open. If a menu is opened during download, the verified install waits for a separate Restart click. A successful chosen restart consumes a one-use resume marker and loads the mission. Store builds do not poll this direct feed.

The native files share the existing 4175 host through a separate public catalog; they do not replace the web game's current artifact or the separate 4174 preview. The catalog contains no signing credentials. Versioned release directories are immutable, publication swaps a catalog symlink atomically, identical retries are allowed and older versions cannot become latest. Use a new version for a correction; do not overwrite a published version.

After a ready commit has passed the local publisher and main/served revisions are verified, install the changed host from canonical main, build/sign the corresponding main client, verify it, then publish:

```sh
# Canonical main only; refreshes the bundled host, preserving its current web artifact.
bash scripts/release/local/install.sh
node scripts/release/native/publish.mjs VERSION /path/to/client.AppImage /path/to/client.AppImage.sig x86_64
curl --fail --proto '=https' https://ashbox.tailb01c12.ts.net:4175/native/latest.json
```

Record the main commit, embedded `build-info.json`, AppImage hash and signature with the release evidence. Re-run the installer to repair an installation; it preserves the preceding AppImage before replacement. Native WebKit storage and an existing browser's storage are distinct profiles; installing does not import a browser save.

## ARM64 builds and complete releases

Use native ARM64 runners such as GitHub's `ubuntu-22.04-arm` for routine ARM AppImage builds. Tauri's current AppImage tooling needs an ARM device or emulator for packaging; the Rust executable can be cross-compiled first. See [Tauri ARM AppImage guidance](https://v2.tauri.app/distribute/appimage/#appimages-for-arm-based-devices).

Ashbox uses a private rootless container with QEMU's ARM64 interpreter, an Ubuntu 22.04 ARM filesystem and the matching GTK/WebKit development libraries. Rust cross-compilation runs on x86_64 for speed; the ARM Node/Tauri CLI packages the result in the emulated ARM environment. The interpreter registry is confined to that container's user namespace. Signing happens outside the builder with the existing protected key. An ARM package added to version 0.0.2 uses the same validated `31c7a39` game source and frontend as its already-published x86_64 counterpart.

Before publication, the publisher checks the ELF CPU against the requested architecture. Both architecture aliases are covered by installer integration tests. Adding ARM64 to an existing version retains the x86_64 manifest and immutable artifact. For subsequent versions, artifact uploads stage privately until every previously supported architecture has the new version; only then does the catalog switch atomically. This prevents a staggered build from making an existing ARM installer return 404 or advertising newer versions with older executable bytes.

The published ARM64 0.0.2 AppImage has SHA-256 `3e5a721f3ad4d52d7b532e84ab66d0bcf27fcb903cbb307b86be918db02dc509`. Under ARM64 emulation, a normal-user HTTPS installation and version launch passed. A disposable 0.0.1 AppImage using the production HTTPS feed updated to those exact signed bytes, reopened at 0.0.2 and retained localStorage and IndexedDB. Initial normal-user testing collided with a root-owned AppImage extraction directory from the updater test; an isolated temporary directory removed that test-environment collision. Full-world software rendering under QEMU crashed or timed out, so these checks establish installation/update behavior, not ARM gameplay or FPS.

For ARM-only functional checks, use `--mode=verify --runtime=tauri` with the native runner. Performance comparison still requires both runtimes. QEMU and software graphics can verify loading, storage and update behavior; they cannot qualify ARM hardware performance. Physical Arch ARM64 gameplay remains a separate device check.

## Verification boundaries

Real integration verification uses a disposable 0.0.1 probe AppImage with a **loopback-only test feed**, then the actual signed 0.0.2 release AppImage. The probe configuration lives only under ignored `benchmark-results`, never in distributable production configuration. It tests malformed/tampered signature rejection without changing the installed image, valid signed replacement byte-for-byte, the new executable's `--version`, and retained localStorage plus IndexedDB after reopening. The production HTTPS path has also passed live signed replacement and storage checks for x86_64 and ARM64.

```sh
# Use WebKitWebDriver matching the WebKit version bundled in the AppImage.
TERRAFORM_NATIVE_WEBDRIVER=/path/to/matching-WebKitWebDriver \
  node scripts/release/native/verify-update.mjs \
  /path/to/loopback-probe.AppImage /path/to/release.AppImage \
  /path/to/release.AppImage.sig /path/to/tauri-driver
npm run test:native:update-ui
```

For the live delivery check, build a separate older probe with the production HTTPS updater configuration (no insecure transport override), then append `live` after an explicit output directory. Live mode downloads the published update and checks replacement/storage survival without changing the public catalog. Keep tampered-signature tests confined to loopback mode.

A host WebKitWebDriver from a newer WebKit can fail with `Automation.resolveBrowsingContext was not found`; use the matching builder driver's libraries, rather than interpreting that automation mismatch as a client crash. Integration reports and screenshots stay under ignored `benchmark-results/` and `test-results/`.

The rendered-game UI test uses mocked native IPC over real gameplay and storage. It exercises failure/retry, completion during a menu, deferred Restart, reload into the six-building colony, one-use resume and keyboard dismissal. Desktop, 390px touch and 360px touch captures include inventories and trusted input counts. It asserts at least 44px update targets and no notice intersection with movement or Jump regions. Synthetic terrain/building fixtures are test setup, not earned progression.

Three whys: the immediate decision is whether to update; the next outcome is returning to the colony with progress intact; a single Update input authorizes the costly download/restart, while dismissal preserves play. Normal success takes one input plus download/restart waits. The tested failure-plus-menu correction takes five pointer inputs on desktop: Update, retry Update, open menu, resume mission, Restart. Touch takes six because the existing navigation disclosure precedes the mission menu. Keyboard dismissal adds focus plus Enter. There are no player scrolls, drags, typing or extra Save steps. The notice reuses the existing web ReleaseNotice. Its desktop position clears the 44px XP hit area, and its touch position reserves joystick height and existing dynamic action clearance. Independent UI audit: Pass after repairing the XP hit-area overlap and touch movement overlap. The final desktop, 390px touch and 360px touch cases passed with true deferred restart, retained structure IDs after reload, visible keyboard focus and canvas focus return. Physical Arch gameplay and narrow landscape/hybrid-pointer layouts remain unverified. Existing hands/XP hit-area overlap is separate HUD debt; it does not intersect the corrected notice.

## Performance comparison

Run the native and Chromium clients with identical embedded build identity, viewport, DPR, quality, six/32-building synthetic fixture and warmup. Keep the desktop unlocked and other GPU workloads quiet. Use repeated alternating runtime trials and retain raw frames plus memory/process-tree evidence.

```sh
node scripts/bench/native-linux.mjs \
  --binary=/path/to/release/terraform-together --driver=/path/to/tauri-driver \
  --mode=verify --scenario=starter --qualities=low --repeats=1
# AppImages are extracted automatically; use a driver matching bundled WebKit:
node scripts/bench/native-linux.mjs \
  --binary=/path/to/client.AppImage --driver=/path/to/tauri-driver \
  --webdriver=/path/to/matching-WebKitWebDriver --mode=verify \
  --scenario=starter --qualities=low --repeats=1
# Only on an unlocked real desktop:
node scripts/bench/native-linux.mjs \
  --binary=/path/to/release/terraform-together --driver=/path/to/tauri-driver \
  --mode=compare --scenario=developed --qualities=low,high --repeats=3
```

`verify` proves fixture restoration and a rendered canvas without claiming FPS. `compare` refuses a known locked GNOME desktop and samples with too few frames. Ashbox's locked desktop suspended native animation frames, so native-versus-browser FPS results are pending. No speed advantage has been established. A WebKit debug renderer string may be privacy-masked; use operating-system GPU evidence as well. Different WebKit/Chromium versions, caches and process trees keep this a cross-runtime diagnostic, separate from the calibrated Chromium regression suite.

References: [Tauri AppImage distribution](https://v2.tauri.app/distribute/appimage/), [official signed updater](https://v2.tauri.app/plugin/updater/), [Linux graphics troubleshooting](https://v2.tauri.app/develop/debug/linux-graphics/), [AppImageLauncher integration behavior](https://github.com/TheAssassin/AppImageLauncher/discussions/679).
