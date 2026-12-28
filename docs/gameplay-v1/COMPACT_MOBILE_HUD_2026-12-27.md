# Compact mobile HUD prototype · 27 December 2026

The touch HUD now keeps a labelled Map/Menu handle at the top right. The closed handle is 108px wide, with two touch targets of at least 44px. Its Menu button reveals seven labelled navigation actions: Atlas, Pack, Build, Terr-A, Scan, Perf and Mission. Opening an interface closes this drawer. Escape closes the drawer and returns focus to its button.

Phones start with the local minimap collapsed. Map reveals a 72px local preview with a Navigate caption; tapping the preview opens navigation. Tablets whose shortest viewport dimension is at least 600px start with the local map visible. The player can still hide it. The full orbital atlas remains a labelled navigation action.

Tool settings start collapsed on touch devices and expand with their title button. Settings and target actions retain the same flowing, scrolling parent. That parent follows the handle, minimap or open drawer, whichever currently occupies the top-right space. Quest/readout clearance also follows the expanded drawer width. The wrapper retains the core release's labelled group semantics.

In short landscape viewports, movement and Jump sit 12px above their safe bottom edges. The tool belt stays between those thumb areas and scrolls when needed. An active Stop walking button sits above Jump. In portrait, its full stack reserves 195px at the bottom of the shared action dock; landscape retains 144px. This fixes an observed 375×667 failure where expanded scanner settings covered Stop walking. Final coarse-pointer rules preserve 44px tool buttons even when compact landscape rules apply.

## Review and tradeoffs

Closed landscape leaves substantially more room around the player and the horizon. The left readout and right handle fit in the top corners, with no permanent seven-button bar. A full belt stays away from both thumbs.

The open drawer deliberately spends upper-right space. It uses two columns in portrait and four columns in short landscape. Its contents push the action dock down instead of covering tool or target controls. On a short portrait phone, long scanner settings and target actions require scrolling the common parent. Target actions remain reachable; the closed settings title restores a much shorter action stack. On landscape with navigation open, the shared action viewport is especially short, so navigation should normally be closed after selecting an action.

The map toggle is labelled Map, and the expanded preview carries a Navigate caption. This gives a visible route to maps even when phones hide the minimap. It costs an additional tap to reach the full atlas or another navigation action. There is no gesture-only menu discovery requirement.

## Validation

Source gameplay matrix: 390×844, 375×667, 768×1024, 1024×768 and 844×390. Each size exercises collapsed UI, expanded local map, expanded navigation, expanded long scanner settings, five tools in the belt, a stable two-action target and an active Stop walking layout. Assertions cover shared flow, viewport bounds, readout and thumb clearance, 44px navigation/tool/target/Stop/Jump targets, scroll reachability and bottom-edge landscape anchoring. The active walking layout is a stationary fixture; ordinary world picking and route arrival use the separate real gameplay tests.

Actual browser clicks cover all seven menu actions, map-preview discovery, Escape focus return, Stop walking and scanner selection. Existing source gameplay cases cover real overflow pile collection, clicked-machine walk/open, camera drag cancellation, paid survey/charging/scout persistence, tablet touch/hardware switching and paid auger settings. TypeScript and focused unit checks pass. Changed-source ESLint has no errors; FieldSurvey retains its existing non-null-assertion warning.

Evidence is under `/tmp/mobile-hud-browser/`. The compact matrix test emits named PNGs for every size/state. Particularly useful comparisons in `compact-mobile-hud-compact-b6b16-tions-and-clear-thumb-space/` are `844x390-collapsed.png`, `844x390-drawer.png`, `390x844-collapsed.png`, `390x844-drawer.png`, `375x667-settings.png` and `375x667-map.png`. Screenshots are QA output and are not committed.

An additional exploratory tap on the shovel slot after the layout/map/Escape sequence left the scanner selected. Retargeting the full 44px slot before the modal loop also failed to change that selection. This is unresolved; it is not claimed to be fixed by moving the assertion. The layout fixture, pointer focus and normal hotbar selection need separate investigation before release. Hotbar selection callbacks were not changed in this prototype. The exact exploratory reproducer and original failure are retained in `/tmp/mobile-hud-hotbar-observation/` (`reproducer.spec.ts`, `error-context.md`, `failed-selection.png`). The main compact-layout matrix excludes that added exploratory assertion and still verifies scanner selection through navigation. Treat ordinary hotbar tap selection as a remaining release qualification, even though the existing keyboard/tool regression passes.

This is an isolated source prototype. No production build, physical Safari validation or performance claim is included. Publication remains coordinated with the core navigation/survey release. The repository iPad smoke check waits for the field-survey test ID and opens navigation before Perf only when that button is visible. This remains compatible with the existing seven-button live HUD and retains PWA, service-worker, HUD and capture assertions. The installed publisher validator must receive this exact change before requesting a local release. Preserve the separate 4174 game.
