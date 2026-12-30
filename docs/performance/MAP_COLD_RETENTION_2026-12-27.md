# Live map opening, retained detail and excavation

Validated source and release results are recorded below. This work continues the Dec27 map milestone on current local main; final follow-up is Dec30. Other development and releases continue normally. No cross-thread benchmark or publication hold is required.

## Result

Surface and globe refinement retain useful visible and pending resolution per world unit. Panning no longer requires every neighbour to be cached before preserving sharp imagery. Useful requests finish before an upgrade; replacing a patch does not fade back to the blurry overview. Surface presentation remains bounded to 16 images and globe presentation to 9 GPU patches. Eviction prioritizes required visible tiles before retained detail: old high-resolution tiles cannot occupy the entire cache and leave a newly exposed viewport edge empty. Exact rectangle-union coverage determines readiness across the whole viewport, including holes missed by fixed sample anchors.

Real terrain and layer changes still invalidate imagery. Invalidated fine images cannot cover a fresh coarser surface or unavailable mask. Failed/missing fine upgrades do not trigger an endless retry loop. Source coordinates, authority, antialiasing, the 96-segment globe, 64/128/256 refinement and selected render scale are retained.

A fresh planet canvas is sized to Babylon's initial CSS/device-ratio calculation before WebGL context creation. This removes the two drawing-buffer resets after context creation; normal viewport resizing remains available. Repeated overview callbacks coalesce into one frame. Bounded counters attribute engine, mesh, texture, stars, upload and first-frame latency. Deferred globe construction yields through a frame and subsequent task before geometry setup. Early close cancels the task; allocation failure disposes and clears the failed renderer so the 2D recovery action cannot call a dead camera.

## Actual excavated terrain

The reported dark rectangles were not excavation footprints. The native terrain renderer removes whole sectors and replaces them with CSG meshes containing surviving ground, rims, walls and floors. The old map received only the sector-removal mask, so it painted every replaced sector as unavailable.

The read-only map source now snapshots detached triangles from the actual exposed replacement meshes. Coordinates use the active runtime frame's engine-to-native conversion. A worker builds a 64×64 spatial index, then samples the highest actual vertical triangle intersection wherever the native top is removed. Retained native triangles win; intact replacement roofs conceal underground floors. Exposed floor depth is compared with the native triangle surface, including when ordinary map sampling is bilinear, so intact nonplanar roofs keep their surface material. The existing palette, slope shading and sea preview shade the sampled ground. Atlas and minimap share this path.

No map pixel performs a scene raycast or rebuilds Manifold. Snapshots cap at 2 MiB per native tile; index construction yields every 128 triangles, with 262,144 total references and 512 candidates per bin. In-flight geometry plus worst-case index reservations have a separate cap equal to the existing source budget, in addition to the ordinary native payload; cache eviction cannot hide retained job memory. Diagnostics expose peak native-job bytes, its bound and geometry-budget skips. Exceeding a bound omits only the replacement soup and preserves the removed-top mask. Unknown ground never becomes an invented floor or old roof.

Mesh lifecycle observers coalesce invalidation after the synchronous CSG refresh. A cheap post-render check of already tracked native ownership pointers also catches the later shader-ready handoff; it does not search the scene or read geometry each frame. A cut within an unchanged sector footprint refreshes a stationary map. The source caches its cavity list, prefers the terrain service's small excavation registry when available, and detaches observers on scene changes/disposal. Neither geometry buffers nor excavation/resource saves are mutated by observation.

This milestone maps replacement geometry available in the active runtime. It does not reconstruct distant unloaded CSG from saved brushes merely to draw a map, establish a physical Mars sea-level datum, or simulate hydrology.

## Player task and audit

The immediate blocker is losing recognizable terrain while navigating, or mistaking a replacement-sector mask for a pit. The next outcome is choosing a route/waypoint around the actual base and returning to play. Refinement and excavation rendering earn no extra controls or confirmation: both happen automatically.

The input sequence remains M/Atlas → zoom or Inspect → pan/zoom → Return to player if needed → Escape/Close. First-use waits are separate from clicks. Repeat refinement adds zero inputs. Recovery uses one tap on Open surface survey; a trusted-click counter verifies that activation. Continuous wheel/pinch, close/reopen and failure fixtures are separate cases. Fault-injected timings are excluded from performance observations. Construction/payment/world undo are outside this map milestone.

| Inventory | Observed evidence and decision |
| --- | --- |
| Text | Existing globe/legend/water prose remains dense; no new explanatory blocks or repeated quality controls are added. Optional prose consolidation is existing debt. |
| Buttons | Measured atlas/zoom faces are 44 CSS px with valid hit centers. Preserve those targets. |
| Stacks | Two direct zoom commands, recenter and close remain; no quality/apply stack. |
| Navigation | Zoom remains the single globe/surface transition. Existing duplicate Locate/Return-to-player wording is unrelated debt. |
| Space | The canvas keeps its existing viewport area; refinement and excavation need no extra panel. Constrained touch evidence includes the surrounding HUD/sidebar. |
| Noise/reuse | Native terrain, CSG, shared palette and existing controls are reused. Actual round/irregular cut geometry replaces false rectangular missing-sector shapes. |

Independent reviewer: `/root/map_ui_audit`. Initial review identified the whole-viewport edge hole and failed-renderer recovery gap; both are addressed and regression-covered. Final rendered/recovery/gesture verdict is recorded with the final gates rather than inferred from unit success.

## Evidence and limits

Saved artifacts, reports, traces, screenshots and DOM inventories live outside Git at `/mnt/sammy/code/.codex-map-cold-20261227/`; final follow-up uses `final-20261230/`.

Historical matched R1 source base is `f912285cbd4740d5710f5433a45e7f74ae3efd64`, candidate runtime `77da760a7f5298a59ae5691f0fc8dc62ee4a9eb3`. Native API observations independently verified ANGLE/RTX 3060: baseline made two after-context dimension assignments, with one width assignment about 152.8ms; candidate made none. Both buffers were 633×446. These instrumented host-concurrent observations establish the removed operation, not a normalized speedup or GPU-completion time. R1 CPU 4.2 cold phase maxima remained 291.6ms desktop and 423.7ms phone; they did not clear 250ms.

The Dec30 host/browser/backend differs. Default GL headed output exhibited a throttled frame clock; default GL headless stalled before world initialization. Those failures are retained. Headless EGL independently verifies AMD hardware and a 60 Hz foreground frame clock; final functional replay uses that backend consistently. An EGL native observation still recorded a 305ms opening task, mostly attributed to engine initialization; another instrumented R1 engine sample was 28.1ms. The variance is reason to withhold a performance acceptance claim. No driver-wide or physical iPad conclusion follows.

The fixed-input v2 runner's host-activity, CPU-reference, foreground-clock, cleanup, raw-evidence and performance gates remain unchanged. Page CPU 4.2 throttling covers the page target; worker/GPU scope, A16 thermal behavior and Safari are not emulated. No global FPS baseline is promoted.

## Final gates

Final candidate runtime: `1660e69bc90b525e0b47bf1bcd12845a52fae2f7`, built with production `resources/`. Build dirty flag reflects QA-only edits during build; runtime files were committed and unchanged. Navigation: 280 cases passed in the combined run; the single new native-budget compatibility failure was corrected, and both affected suites pass22/22 with unchanged assertions. Type checking passes and targeted runtime lint has zero errors (nine warnings). Nine QA-script tests pass. Final production, visual, recovery and served revision results are appended after execution.
