# Ashbox iPad releases

The private play URL is [Terraform Together on Ashbox](https://ashbox.tailb01c12.ts.net:4175/). Connect the iPad to the tailnet. In Safari, use Share → Add to Home Screen, enable Open as Web App if offered, then tap Add. The game needs a connection. If the server is unreachable after installation, the worker offers a retry. The worker leaves assets, terrain, saves and gameplay responses to the browser. Saves on the old HTTP port, other browsers and a new Home Screen installation may be separate.

Open **Perf** after entering the game, start a capture, close the panel, play, then reopen the panel to stop and download the report. Check [build identity](https://ashbox.tailb01c12.ts.net:4175/build-info.json) before comparing runs.

## Updates during play

The compiled game checks the published revision when a mission starts, every minute while visible, and when the app regains focus or reconnects. The bottom-left notice waits until menus, placement and performance recording are finished. Movement, camera and collection stay available.

* **Update** checks the server again, saves player coordinates and colony data, then reloads directly into the mission. A failed check or save leaves the session open.
* **×** dismisses that revision for the current mission. A different revision can appear later. A rollback also counts as a change.
* Builds before `workspace-d35b8f5-ipad-r3` need one manual reload. On iPad, close the older Home Screen app from the app switcher and reopen it.

## Construction controls

Aim at a construction hologram to see one action list. Tap **Open build menu** (F) to inspect that site or **Deposit from pack** (E) to deliver carried materials. Shortcut badges appear after keyboard input. A third action can use Q when the target offers one.

The icons show only materials still needed after deliveries and incoming freight. **Need** is the remaining quantity, **Pack** is what you carry and **Send** is the amount the next deposit can transfer. A dash means none. The inspector's **Deliver now** can also use eligible storage and shows **Depot** when it contributes.

Tap a highlighted material icon to see the recipe and missing ingredients. The quantity starts at the shortest whole-batch order that covers the shortfall, up to 100 batches per craft. Raw materials show gathering advice. Click an ingredient row to follow its own recipe in the same dialog; Back returns to the previous material without resetting its quantity. Crafting adds the output to your pack. A separate deposit still confirms the transfer.

## Working agreement

* Use `npm run dev` for Vite hot reload, or `npm run dev:play` for a session insulated from source reloads. Keep development ports local.
* The iPad server runs the compiled game. The normal production entry is `npm run build:app` using `vite.app.config.ts` and `dist-app`. Native packaging and CI share that entry. They can build independently of the local publisher.
* Ashbox publishes **local main** from `/home/ash/Terraform-Together`. Local commits and fast-forward merges queue through Git hooks. GitHub, the Sammy clone, legacy previews and the retired `ipad-release` branch are independent. The publisher never pushes to a remote.
* Start a linked worktree from local main. Follow the checklist in `AGENTS.md`. Only a tip with the exact Git trailer `Local-Release: ready` on `codex/*` or `agent/*` requests integration. Ordinary commits remain drafts. Each branch has its own queue slot. A newer ready tip replaces that branch’s prior request.
* The publisher prepares the combined commit with Git in memory, checks TypeScript, runs the game unit suite for changed agent candidates, builds the production application and checks the PWA in Chromium. Direct main releases run the focused release tests. The committed files determine the build. Unstaged and untracked edits never enter it. A merge conflict, dirty overlap or failed validation leaves the branch available for repair.
* Only a successful candidate can fast-forward main. The publisher reuses the tested artifact and checks both the loopback host and Tailscale HTTPS after promotion. A failed live check restores the previous served game. Main retains the validated commit for retry. Run `bash scripts/release/local/status.sh --wait` to verify ancestry and served build identity. A documentation-only change can share the previous game revision.
* Resolve any conflict in the agent worktree, test and make a fresh ready commit. To retry the identical ready tip after a transient failure run `git hook run post-commit` in its worktree. For an already merged commit, queue main from the canonical checkout.
* Installed packaging tools live under `~/.local/share/terraform-ipad`. The publisher uses the committed web application and its npm lockfile. Older revisions missing the app shell use the copy of the Vite app config, entry template, install metadata and icons captured at setup. Install again after changing the host, hook, checks or fallback packaging. The installer refuses to replace an unrelated post-commit hook.

## Local operations

Run these from the main checkout as the Ashbox user. Installation requires Node 22, npm dependencies, Playwright Chromium and a running systemd user manager.

```sh
bash scripts/release/local/install.sh
systemctl --user status terraform-ipad.service terraform-publish.path
journalctl --user -u terraform-publish.service -n 30 --no-pager
curl -fsS http://127.0.0.1:14175/build-info.json
```

One administrator action enables private HTTPS if port 4175 is still absent in `tailscale serve status`. This command adds only the game port.

```sh
sudo tailscale serve --bg --https=4175 http://127.0.0.1:14175
curl -fsS https://ashbox.tailb01c12.ts.net:4175/build-info.json
```

The hooks write main requests and per-branch submissions atomically. The path unit queues a low-priority user service. Closely spaced commits are combined. Builds use a temporary export of the requested branch and an isolated dependency cache. A candidate on loopback 14176 must pass a Chromium touch check covering install metadata, service worker, reload, Play, the HUD and the performance menu. This checks functionality, not physical device FPS. A superseded build is discarded. A successful one changes a symlink and checks the live HTML. The previous build remains available for rollback and requests for older hashed chunks. The host sends compressed JavaScript and CSS and revalidates the entry page.

```sh
# Build and check main without changing the live game
~/.local/share/terraform-ipad/tools/publish.sh --verify

# Queue main manually
printf '%s\n' refs/heads/main > ~/.local/share/terraform-ipad/request

# Switch to the preceding tested version
~/.local/share/terraform-ipad/tools/publish.sh --rollback

# Pause or resume automatic publication
systemctl --user stop terraform-publish.path
systemctl --user start terraform-publish.path
```

Pause the path and let an active build finish before rolling back if the version must stay pinned. A manual rollback swaps current and previous. The queue retains requests made during a pause. The service has no access to the Tailscale admin configuration.

### Storage and repeat commits

The publisher waits five seconds to combine commits and checks for newer requests between expensive steps. If the committed game, build configuration, dependencies and release scripts match the clean live revision, the queue leaves the running build and its revision unchanged. For a documentation-only change, look for `Release inputs unchanged` in the journal. Manual verification still runs the full checks.

The publisher keeps the current and previous builds and one matching npm installation. It checks free space before export and before installing a changed dependency set. Under the publish lock, the next run removes abandoned build directories, recovers an interrupted dependency swap and retires older publisher-generated releases. Failed validation leaves the game running. Manual preview folders, other listeners, QA evidence and Git worktrees are outside this cleanup.

Progression, excavation, storage and automation QA servers use private temporary Vite caches. Normal exit removes the cache. The next QA server reclaims caches from dead processes. Run the isolated cleanup and hook tests from the repository root.

```sh
node --test scripts/qa/temporary-cache.test.mjs
bash scripts/release/local/test.sh
```
