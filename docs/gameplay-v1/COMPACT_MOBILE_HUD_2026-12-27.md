# Compact mobile HUD · 27 December 2026

The touch HUD now keeps a labelled Map/Menu handle at the top right. The closed handle is 108px wide, with two touch targets of at least 44px. Its Menu button reveals eight labelled navigation actions: Atlas, Quests, Pack, Build, Terr-A, Scan, Perf and Mission. Opening an interface closes this drawer. Escape closes the drawer and returns focus to its button.

Phones start with the local minimap collapsed. Map reveals a 72px local preview with a Navigate caption; tapping the preview opens navigation. Tablets whose shortest viewport dimension is at least 600px start with the local map visible. The player can still hide it. The full orbital atlas remains a labelled navigation action.

Tool settings start collapsed on touch devices and expand with their title button. Settings and target actions retain one flowing parent. In portrait, actions stay just above the measured Jump/Stop stack and settings scroll above them. Landscape follows the handle, minimap or open drawer. Quest/readout clearance also follows the expanded drawer width. The wrapper retains the core release's labelled group semantics.

In short landscape viewports, movement and Jump sit 12px above their safe bottom edges. The tool belt stays between those thumb areas and scrolls when needed. An active Stop walking button sits above Jump. Portrait uses the actual control bounds with an 8px gap, including safe-area and orientation changes. Coarse-pointer rules preserve 44px tool buttons even when compact landscape rules apply.

## Review and tradeoffs

Closed landscape leaves substantially more room around the player and the horizon. The left readout and right handle fit in the top corners, with no permanent seven-button bar. A full belt stays away from both thumbs.

The open drawer uses upper-right space, with two columns in portrait and four columns in short landscape. Expanding settings closes navigation and opening navigation collapses settings. On a short portrait phone, long settings scroll independently while the target block stays at its thumb position. Landscape retains a shared scrolling action viewport.

The map toggle is labelled Map, and the expanded preview carries a Navigate caption. This gives a visible route to maps even when phones hide the minimap. It costs an additional tap to reach the full atlas or another navigation action. There is no gesture-only menu discovery requirement.

## Validation

Source gameplay matrix: 390×844, 375×667, 768×1024, 1024×768 and 844×390. Each size exercises collapsed UI, expanded local map, expanded navigation, expanded long scanner settings, five tools in the belt, a stable two-action target and an active Stop walking layout. Assertions cover shared flow, viewport bounds, readout and thumb clearance, 44px navigation/tool/target/Stop/Jump targets, scroll reachability and bottom-edge landscape anchoring. The active walking layout is a stationary fixture; ordinary world picking and route arrival use the separate real gameplay tests.

Actual browser clicks cover all seven menu actions, map-preview discovery, Escape focus return, Stop walking and scanner selection. Existing source gameplay cases cover real overflow pile collection, clicked-machine walk/open, camera drag cancellation, paid survey/charging/scout persistence, tablet touch/hardware switching and paid auger settings. TypeScript and focused unit checks pass. Changed-source ESLint has no errors; FieldSurvey retains its existing non-null-assertion warning.

Current portrait, multitouch and compatibility-click evidence is described in [the input report](MOBILE_PORTRAIT_MULTITOUCH_2026-12-27.md). Current layout screenshots are under `/tmp/mobile-portrait-layout-final/`; the original prototype comparisons remain under `/tmp/mobile-hud-browser/`. QA screenshots are not committed.

The original exploratory hotbar failure was reproduced on the live build: hidden removal controls intercepted tool taps. Release `413efb0` fixed that defect by limiting removal controls to inventory mode. This candidate preserves that fix and also supports tool and empty-hands selection while a separate joystick finger stays held. The original diagnosis and failure are retained in `/tmp/mobile-hud-hotbar-observation/`.

Publication uses the local-main release process. The compatible iPad smoke check waits for the field-survey test ID and opens navigation before Perf only when its button is visible, retaining the PWA, service-worker, HUD and capture assertions. That checker was integrated and installed before this candidate's release request. Browser evidence uses Chromium touch emulation; it is not physical Safari validation or a calibrated performance result. The separate 4174 game is preserved.
