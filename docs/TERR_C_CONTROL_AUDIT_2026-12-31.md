# Terr-C controls and local work

Terr-C has one Drive entry in either inspector. The shared cab has Tracks, Dig and Tunnel borer modes, remembers the last choice, and returns focus to the inspector on exit. Mode selection does not install a kit or issue a terrain stroke. Manage contains dig boundaries, quarry replacement and disclosed recovery; Operate contains the collection job. Blockers stay above the inspector's scrolling content.

The original building is the home/unloading location for inventory, cables and freight. Tracks save a separate working pose within 64 m of home, matching the existing quarry planner envelope. Each paid load stays aboard while the rig retraces its driven route home, unloads once, then returns to work. Return home parks the machine and removes only the local pose. Loaded, blocked, unpowered and full-buffer trips retain custody across reload. Packing, retirement and tunnel-kit installation wait for home. Working reserve readouts follow the work location. The ore drill still has its existing 6–24 m reach from that location.

The yield rule remains four cubic metres per Regolith. Travel adds time; this change does not multiply excavation yield, replenish reserves or fabricate ore. The boundary/depth editor and its yield estimate remain the sloped-quarry implementation. Native terrain, roof clearance and obstacles govern movement; saved routes do not authorize teleporting through a later obstruction. No new cavern editor or world Undo/Redo is introduced.

## Tool handoff findings

- Dig selects the job's mechanism: bucket for regolith, rock drill for an angled surface bore, ore drill for a surveyed ore order. Bucket/Rock drill remain direct manual choices for a regolith job. An assigned ore drill finishes returning its load before manual work can start.
- Manual and automatic attachments were both visible. The manual controller now owns attachment visibility; travelling rigs stow the active manual mechanism. A stroke in flight blocks a tool/mode change until its saved result is known.
- Bucket cuts used random worker IDs, so retries created fresh jobs. Bucket strokes now have stable spatial IDs. Pending cuts keep the same request and paid cycle until completion; acknowledgement preserves the selected tool. Ore worker preparation also retains its paid cycle.
- Reopening Tracks cloned a sliced reactive route containing point proxies. Route coordinates are now materialized before reuse. Recall-save failure retains a visible error, remounts a usable controller and supports retry or cancel.
- Ore range used to imply physical access. The shared production/inspector check now identifies the approach obstruction, unloaded terrain, or steep slope/open cut, and checks the homeward leg for a returning load. Discovered vein footprints, the selected approach, home and the local return route are drawn over terrain while inspecting or driving. These outlines do not discover or grant ore.

## Interaction audit

The immediate decisions are choosing a mechanism, aiming/issuing one stroke, and resolving a physical access blocker so material reaches the home buffer. Three direct mode tabs earn their space because switching is frequent. Target/hauling setup and replacement management are occasional and disclosed or moved to Manage. Kit installation and Follow remain explicit commands because they spend material or configure a multi-field job; an installed tunnel target applies immediately, skips the same choice and restores the saved value on failure.

Baseline: three separate launchers and exits, plus replacing an ore order merely to move. Current: Drive → remembered mode, then one click per mechanism switch. The r7 measured task used eight desktop clicks plus W down/up and Escape, or nine touch activations plus Escape, including a same-mode check, Bucket→Rock drill→Bucket correction, actual Scoop, Tunnel borer and Return home. r8's installed-target/hauling sequence used nine activations. Final evidence adds real aiming drag, mesh-start failure/reopen, failed recall save/retry, camera access with settings open/closed, Manage and the existing-factory quest route. Engineering setup and fault injection are separate from player inputs.

The independent UI audit identified and prompted fixes for repeated replacement/reserve blocks, hidden startup feedback, notification/minimap overlap, hidden embedded hauling selectors, redundant Set target, settings covering the tunnel instruments, stale return-route warnings, existing-factory construction costs, and excessive phone chrome. Current layout keeps one primary action per decision, 44 px ordinary controls, actual errors above scrolling, and target/hauling below the measured instrument row and above the driving pad.

## Verification

- Relevant terrain, production, movement, inspector, quest and tool tests: 145 passed, two pre-existing skips before the final small mobile-quarry retirement/readout guard; that guard has its own focused checks.
- Real desktop/touch runs verified movement with unchanged home, actual worker excavation and one delivered Regolith, recall, tool/mode switching, blocked/cleared ore approach, immediate installed target and actual Terr-D/Storage assignment. Assignment is not proof of a completed tunnel delivery.
- Independent game_ui_auditor verdict: **Pass** for the reviewed UI scope. The final eight-case desktop/touch integrated run passed, including both inspector hosts and persisted local work; the High-quality under-cover quarry-drive regression also passed. The later local-main validation and served revision are verified by the release publisher.
- After integrating the shared-colony release from local main, TypeScript, 32 focused production/persistence/control checks and all eight desktop/touch gameplay cases passed again. The previous Terr-C publisher candidate passed all 3,239 tests before being superseded by its test-budget correction.

Evidence is outside Git at `/mnt/sammy/qa/terr-c-controls/`, including rendered captures with DOM inventories and state/input reports. Fixtures prepare flat RAW terrain, owned machines, surveyed ore or an installed borer; they are not a funded fresh-save progression claim.

The boundary editor quotes depth and yield from the saved work location while keeping the original home/base and surface opening. A mobile rig therefore does not quote the shallow home stage after descending underground.
