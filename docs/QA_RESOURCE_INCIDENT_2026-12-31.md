# Ashbox QA resource admission and incident

On 2026-12-31, concurrent agent QA exhausted Ashbox's available memory and CPU. Our local-player feature trials contributed alongside other worktrees. This was a host scheduling and lifecycle failure; the evidence does not identify one game simulation loop as the sole cause.

## Observations and containment

The initial retained snapshot showed 4,494,592 kB MemAvailable, essentially no free swap, CPU pressure `some avg10=37.84`, and memory pressure `some/full avg10=4.31/3.38`. Subsequent observations fluctuated with load. An esbuild helper held about 2,834 MiB RSS, individual game renderers used roughly 100–140% CPU, and video encoders used about 78% CPU. Multiple Vite, Chromium, Vitest/tsc and video jobs overlapped across independent worktrees. Some Vite and browser helpers survived interrupted runners or stalled trace cleanup.

We coordinated a heavy-job hold across 13 active Terraform threads. Each owner stopped its own jobs and recorded ownership; no global Chromium kill or broad process-name cleanup was used. The local-player service was stopped and its goal paused. Live games, personal applications, saves and worktrees were preserved. The publisher was inactive at the observed peak, but is covered by the patch.

After the stop, MemAvailable reached 32,802,972 kB. A later retained snapshot showed 33,255,188 kB (31.7 GiB), CPU pressure avg10 zero, memory pressure avg10 zero, and two live vmstat samples at 94% idle. Historical swap occupancy remains high; it is not a reason to flush swap or to classify the now-idle host as busy.

Private evidence is under `/home/ash/.local/share/terraform-qa/resource-incident/`: `processes.json`, `jobs-before-stop.json`, initial and after-stop memory/pressure/vmstat snapshots, and `owners/*.txt`. These are operational artifacts, not committed player data.

## Root cause

The follow-up swap inventory also found a storage gap: `/tmp`, `/dev/shm` and `/run/user/1000` are tmpfs. Occupied swap greatly exceeded live processes' reported swapped anonymous memory because cold temporary files remained there. We verified and removed 15 abandoned Vite optimizer caches and five unused Terraform AppImage extractions, reclaiming 5,516,795,904 allocated bytes (5.14 GiB). Each path was rechecked for UID, inode, content type and open references. A separate owner reclaimed 836,620,288 bytes of duplicate evidence and compile cache after comparing durable copies. Free swap increased from effectively zero to about 6.4 GiB without a swap reset. The inventory and exact removal receipt are retained beside the incident snapshots.

We also moved the wholly user-owned native toolchain (6,368,288,768 allocated bytes) from `/tmp/terraform-native-tools` to private local SSD storage under `/mnt/TeeBee/agent-sandboxes/terraform-qa-cold/`. A checksum comparison found no differences, hardlinks and relative symlinks were preserved, and an atomic exchange left the old path pointing to the verified copy. The compiler passed through both paths before retiring the RAM copy. Receipt: `native-tools-migration.json`. The ARM guest, privileged metadata, binfmt and driver hardlink were left intact. After this step, available RAM measured 35.5 GiB and free swap 12.35 GiB, with two live CPU samples 97% idle and no swap-in/out. Remaining cold toolchains, dependencies, evidence and application pages were preserved rather than discarded.

Each thread bounded its own trial but had no shared host budget. Parallel delegation multiplied full browser/server/compiler stacks. Port and cache isolation prevented test collisions while allowing resource demand to add up unchecked. Retrying slow startup added more work during pressure, and helper cleanup depended on the parent reaching its normal shutdown path. There was no shared queue, headroom gate or enforced lifecycle for a whole QA job.

The preventive change keeps source work parallel and serializes expensive host work. It also bounds workers inside a job; serialization alone would still let a test runner use every core.

## Run a job

Guarded npm scripts acquire the lane automatically on Ashbox. Installation, custom runners and older worktrees must use the canonical launcher:

```sh
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs status
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=install -- npm ci
node /mnt/sammy/code/Terraform-Together/scripts/qa/host-resources.mjs run --kind=browser -- npm run qa:colony -- --label=trial-01
```

Kinds are `browser`, `build`, `test`, `types` and `install`. Optional `--wait-ms=N` and `--timeout-ms=N` precede `--`. Defaults are ten minutes waiting and 45 minutes running. A blocked admission exits 75 without running the command; an admitted child's 75 becomes 1, so a failed check cannot masquerade as a queue deferral. Runtime/emergency stops exit 124. Signals retain their signal status. On other hosts commands run normally; this is Ashbox coordination, not a cross-platform sandbox.

The shared state is `/run/user/<uid>/terraform-qa-host`, independent of worktree, port and TMPDIR. `status` shows the owner, queue and live pressure. An inherited lease can be reused only within the valid owner's ancestry and scope; copying an environment token does not authorize another job. The local publisher acquires the lane per expensive phase, yields between phases and safely requeues an admission timeout without replacing a newer branch submission. Install the updated publisher tools from canonical main after integration. Its aggregate hard service deadline is 60 minutes; an explicit cancellation or hard service timeout still requires retrying an unchanged ready tip with `git hook run post-commit`.

## Budget and cleanup

Admission requires at least 12 GiB MemAvailable, memory PSI avg10 below 5% some and 1% full, and CPU PSI some below 60%. Running jobs stop after two consecutive emergency samples below 6 GiB available or at least 15% some / 5% full memory pressure. Historical load average and swap occupancy are not admission inputs.

Each admitted job gets an owned systemd scope capped at six CPU cores, 12 GiB memory high and 16 GiB memory max, with a runtime deadline and five-second stop budget. Browser workloads disable access to the desktop session bus so Chromium stays in the owned scope instead of moving itself into a desktop application scope. This applies to nested browser jobs too; ordinary desktop applications keep their bus. Managed browser jobs therefore cannot use desktop session portals; browser HTTP, WebSocket, screenshots and local storage remain available. esbuild Go scheduling defaults to two threads. Vitest defaults to one minimum and two maximum workers; Playwright configurations use one worker. The lock spans cleanup, so the next job cannot overlap surviving owned helpers.

Cleanup stops only the UUID scope created for that job. Helpers observed moving to another scope require matching ownership, start time and lease before they can be signalled. A lost parent triggers cleanup, and the next waiter recovers an abandoned lease before evaluating headroom. Review regression tests cover symlink entry points, queueing, copied leases, cancellation, rapid parent loss, stale owners, detached children and pressure stops.

This is a cooperative operational guard, not a security boundary. Direct raw commands in old worktrees and manually launched browsers can bypass it. Persistent shared observers, local model players, dev servers and personal apps are outside the exclusive lane. Their owners must stop idle sessions and coordinate them during pressure. A helper that both escapes containment and reparents before discovery may evade descendant tracking; never compensate by killing an unrelated browser scope. Stop the owner, inspect exact PIDs/start times and ask its owner to close it. Resource-blocked QA is recorded as blocked, then retried after capacity recovers with its original evidence preserved.

Do not keep large dependency installations, toolchains or durable evidence in RAM-backed scratch. Use a task-owned disk location and keep its paths in the handoff. Reuse dependencies only when they match the task's package and lockfile. A verified cold toolchain can move to private disk storage with its old path preserved, but only after checking active references and verifying the copy; unique build outputs and profiles are preserved. `status` exposes occupied/free swap and resident shared memory for diagnosis, while admission continues to use current available RAM and PSI.

The private `resume-manifest.json` records all 13 game peers, their branches, retained evidence, unfinished checks and restart steps. It verified 47 retained paths. An interrupted run remains interrupted; a checkpoint is a restart point, not a passing result. All registered worktrees remain protected unless their owner completes the normal integration and cleanup procedure.

## Verification

Guarded command output belongs to its `terraform-qa-<UUID>.scope` in the journal.
The publisher service log shows its admission line but can omit the child test
failure details after the child moves into that scope. Read the named scope with
`journalctl _SYSTEMD_USER_UNIT=terraform-qa-<UUID>.scope --no-pager`, or filter by
the recorded child PID. An empty publisher-only log is not evidence that a check
passed. Preserve the candidate revision and exact scope/PID with the failure.

Navigation QA later found a separate startup stall with healthy host headroom: visor and fog injections both declared `ttRay` in the same fragment scope. The player remained at “Spawning player…” and the trace contained shader compilation errors. Namespacing visor locals preserves the optics and fog algorithms; a regression checks the actual combined blocks. Corrected desktop trials reached the player and completed paid native flight, return and reload. The failed artifact remains under `hermes-nav-01/evidence/navigation-01/`; it must not be retried as a presumed resource problem without inspecting rendering evidence.

The next controller trial exposed a private QA-host setup gap: `/build-info.json` returned Vite HTML. The QA host now identifies source builds explicitly with Git revision/dirty state; production identity parsing stays strict. Metadata failure captures a diagnostic and closes the context so trace/video can finalize. The failed trial is retained separately under `navigation-02/`, and the subsequent actual-controller navigation trial passed.

Use the isolated launcher and temporary-cache tests and the release shell fixture first. They create their own state and short owned processes. The publisher-restrictions no-op passed with NoNewPrivileges and PrivateTmp. TypeScript passed. The guard suite passed 15 tests, the temporary-cache test passed, and release shell fixtures passed. Focused ESLint passed. Direct and nested browser-kind tests also verify isolation without breaking child systemd access. Real blank-browser probes exercised both bundled and distro Chromium: the first proved both migrated to application scopes; disabling their session bus kept both in the owned scope, and both closed without leftover PIDs. Recheck this behavior after changing the launcher. Retained browser probe evidence is beside the incident snapshots. Keep normal gameplay acceptance separate: this infrastructure patch does not establish a new colony strategy or validate the unfinished local-player features.

The official release passed 518 test files (3,885 tests, two skipped), production compilation and the touch browser check, then served `aae82008453a8d80677cc52094e6d0dce214bc98`. The follow-up swap telemetry has an additional pure parser test. The installed launcher and publisher were compared with canonical main. An older owner's 45-minute service override was backed up and retired by that owner; the effective service deadline is one hour. The installer reported an unsupported chmod on the NTFS hook file after updating the tools and units: both hooks were then verified byte-identical to the committed script and executable, and the path unit was restarted to finish installation. No unrelated hooks or overrides were replaced.
