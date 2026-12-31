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

| Inventory   | Observed evidence and decision                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text        | Existing globe/legend/water prose remains dense; no new explanatory blocks or repeated quality controls are added. Optional prose consolidation is existing debt. |
| Buttons     | Measured atlas/zoom faces are 44 CSS px with valid hit centers. Preserve those targets.                                                                           |
| Stacks      | Two direct zoom commands, recenter and close remain; no quality/apply stack.                                                                                      |
| Navigation  | Zoom remains the single globe/surface transition. Existing duplicate Locate/Return-to-player wording is unrelated debt.                                           |
| Space       | The canvas keeps its existing viewport area; refinement and excavation need no extra panel. Constrained touch evidence includes the surrounding HUD/sidebar.      |
| Noise/reuse | Native terrain, CSG, shared palette and existing controls are reused. Actual round/irregular cut geometry replaces false rectangular missing-sector shapes.       |

Independent reviewer: `/root/map_ui_audit`. Initial review identified the whole-viewport edge hole and failed-renderer recovery gap; both are addressed and regression-covered. Final rendered/recovery/gesture verdict is recorded with the final gates rather than inferred from unit success.

## Evidence and limits

Saved artifacts, reports, traces, screenshots and DOM inventories live outside Git at `/mnt/sammy/code/.codex-map-cold-20261227/`; final follow-up uses `final-20261230/`.

Historical matched R1 source base is `f912285cbd4740d5710f5433a45e7f74ae3efd64`, candidate runtime `77da760a7f5298a59ae5691f0fc8dc62ee4a9eb3`. Native API observations independently verified ANGLE/RTX 3060: baseline made two after-context dimension assignments, with one width assignment about 152.8ms; candidate made none. Both buffers were 633×446. These instrumented host-concurrent observations establish the removed operation, not a normalized speedup or GPU-completion time. R1 CPU 4.2 cold phase maxima remained 291.6ms desktop and 423.7ms phone; they did not clear 250ms.

The Dec30 host/browser/backend differs. Default GL headed output exhibited a throttled frame clock; default GL headless stalled before world initialization. Those failures are retained. Headless EGL independently verifies AMD hardware and a 60 Hz foreground frame clock; final functional replay uses that backend consistently. An EGL native observation still recorded a 305ms opening task, mostly attributed to engine initialization; another instrumented R1 engine sample was 28.1ms. The variance is reason to withhold a performance acceptance claim. No driver-wide or physical iPad conclusion follows.

The fixed-input v2 runner's host-activity, CPU-reference, foreground-clock, cleanup, raw-evidence and performance gates remain unchanged. Page CPU 4.2 throttling covers the page target; worker/GPU scope, A16 thermal behavior and Safari are not emulated. No global FPS baseline is promoted.

## Final gates

The validated map runtime is `b236022`; production artifact is `final-20261230/recovery-final-build` (entry `assets/index-CNUNXtIN.js`). Map/navigation modules and both Vue map layers remain byte-identical after integrating current local main's production goals, ARM delivery and construction loop. The normal publisher validates/builds the combined main; merged/served identities and actual-host results belong to the external validation summary.

- All 283 navigation tests across 51 files pass. Focused source/invalidation/lifecycle checks pass 33/33, including deferred shader readiness. Corrected initialization/transition checks pass 11/11. Combined TypeScript passes after adding the existing renderer probe's missing declaration; runtime lint has no errors.
- The unchanged normal-path matrix passes all four native/page-CPU 4.2 mouse/touch profiles for warm/cold viewing, pan, actual cross-LOD retention and bounds. Ordinary Dig/F exact height/RGBA reload and desktop/touch saved-CSG floor/reload also pass. The initial run retained one demonstrated fallback-banner failure; it was stopped before repeating that known failure on the old artifact. It is not described as a green whole-suite run.
- On the corrected artifact, six production cases pass: desktop and CPU 4.2 touch floor/reload, allocation failure→one fallback tap→working zoom→close/fresh reopen, and close-before-ready cancellation→fresh reopen. The banner is removed on successful fallback; the failed canvas loses active/backdrop/caption and keyboard focusability.
- Existing continuous gesture tests pass 3/3, with one intentional desktop-only pinch skip covered by touch. Both fingers remain down across the handoff. Destination/waypoint and body-position assertions remain unchanged.
- Real-source saved-habitat wheel replay passes with zero page errors. The footprint, entrance and body marker stay coherent; full viewport coverage and globe return pass. Return to player intentionally recenters the close shot. Independent rendered review is **Pass for the bounded map changes**. Forty-four-pixel touch controls and valid hit centers are confirmed.
- Nine QA-script tests pass. The original trace-writing failure and incompatible/throttled GL observations remain retained. The large exact pixel assertions now run in their own trace-off project, preserving all assertions and screenshots; other projects retain traces.

Final evidence uses `/home/ash/.codex/visualizations/2026/12/21/01a299b7-c263-76b3-9ba8-8293a8f9a589/map-validation-20261230/` after the external QA writer reported ENOSPC despite available volume space. `functional/` retains the original failure and successful normal paths; `corrected-recovery/`, `corrected-recovery-gestures/` and `real-base/` contain the corrected exact-build evidence and DOM inventories.

Nonblocking visual limits remain: loaded terrain can show a rectangular change in grain/detail against surrounding imagery. This is not an uncovered gap; uniformly seamless source-detail blending is not claimed. The compact phone capture hides its minimap, so desktop minimap and touch atlas/3D rendering are visually verified, while a visible compact-phone minimap is not. Existing duplicate recenter controls and repeated legend/water prose remain separate layout debt. No physical-iPad certification, accepted cold-budget clearance or calibrated baseline promotion is claimed.

Run against an already-built artifact; no source server or shared-job pause is needed:

```sh
LIVE_MAP_QA_URL=http://127.0.0.1:4491 \
LIVE_MAP_QA_OUTPUT=/mnt/sammy/code/.codex-map-cold-20261227/qa-repeat \
LIVE_MAP_HEADLESS=1 LIVE_MAP_ANGLE=gl-egl LIVE_MAP_EXPECT_HARDWARE=1 \
npx playwright test -c playwright.live-map.config.ts
```

Use `playwright.live-map-gestures.config.ts` for the existing uninterrupted pinch/wheel cases. Headed/default GL remain available by omitting the backend overrides. A different backend or browser must be recorded as a different performance environment; flags never substitute for the actual renderer probe.

## Live-host refinement follow-up (Dec30)

The actual HTTPS follow-up on served `9684fb1` passed ordinary Dig/reload, desktop and page-CPU4.2 touch CSG floor/reload, and touch retention. Desktop retention failed once: a required edge tile remained stale/coarse after the queue drained. That failed report is retained in `live-host/`; its exception was not captured, so the exact cause of that occurrence is unconfirmed. Three unchanged desktop repeats and one synthetic 500ms worker-dispatch-delay repeat passed. Those repeats do not erase the failure or establish a performance improvement.

A deterministic follow-up exposed two concrete recovery holes. Queue saturation rejected with an ordinary error, which consumers latched as a permanent failure. Also, source synchronization could synchronously abort a consumer after the adapter's initial signal check, while the surface had not yet published all newly visible targets. The follow-up distinguishes temporary queue pressure, wakes waiting consumers only when an actual queued slot is freed, rechecks cancellation after synchronization, and publishes the complete visible target set before starting requests. Useful imagery stays valid during pressure; permanent source failures remain bounded. No queue, image, texture or quality limits increase, and no timer retries are added.

Surface diagnostics now include bounded request summaries even for tiles with no accepted data; failure-only browser attachments preserve their actual errors. The optional worker dispatch delay is explicitly synthetic and excluded from performance comparisons. Final follow-up checks, independent review and release identities are appended to the external validation summary after normal publication.

Follow-up source gates pass on the latest-main merge: 299 navigation tests across 52 files, TypeScript and zero lint errors. The immutable `capacity-final-build` was built from clean `befd21b`; map/globe/surface/minimap source remains byte-identical after merging `5f5fed4`. Its full functional run passed all 14 view, retention, excavation and recovery cases, with six deliberate profile skips. The first edit/reload assertion incorrectly required an optional intermediate 128-pixel parent to remain in cache after reload. That failed report is preserved. The corrected test waits for the final target LOD/pixel cap, checks all cache budgets, requires an actual Dig height change, and retains exact durable records, heights and RGBA comparisons; it passes on the same unchanged artifact. Continuous gesture checks pass 3/3 with the touch-covered desktop pinch skip. Raw timing remains host-concurrent and cannot promote a baseline.

The gesture visual audit required an additional settled-frame replay. Polar handoff captures initially showed wedges/bands; after transition completion, queue idle and two rendered frames, these resolved to continuous pale terrain. A stale failure caption remained despite zero tile requests and a healthy globe backdrop. Its unused 2D overview had subscribed to global invalidations, baked an unnecessary 2.65 MB canvas, and latched old failure copy even after its own metadata recovered. Lazy overview activation now prevents never-used fallback work; coarse status follows the actual displayed owner and clears after recovery. Separate north/south red/green regressions repair the geographic consumer's invalidation contract. These findings do not establish the original live edge exception's cause. The interrupted intermediate build is retained and is not an accepted artifact.

Final rebuilt runtime `6f77eef` passes 306 navigation tests in 52 files, TypeScript and lint with zero errors. Settled mouse/touch gestures pass 3/3 plus the touch-covered desktop skip; all three settled states show zero unused overview canvases/bytes and no request errors. The final matrix passed 14 cases with six deliberate skips and retained one throttled-touch oracle failure: the failure capture had returned to Refining surface despite the earlier stage/queue-idle check and yielded no current floor samples. The test now requires the final refinement stage, zero stale data and idle work across rendered frames before sampling. The same artifact then passes both desktop and CPU4.2-touch floor/reload cases with the original >12 sample requirement, 0.02-unit triangle-height tolerance and exact durable-state checks. All 15 unique map scenarios are covered; original failures remain available. Actual-host publication identity, real-source replay and final independent verdict belong to the external validation summary.

Independent final verdict is **Pass for the bounded map changes** in `6f77eef`, including final real-source habitat/deep/recenter/globe-return captures with zero page errors. The map, minimap, WorldManager and excavation-service bytes remain unchanged after integrating local main `85be967`; final combined TypeScript passes. No new controls or Apply steps were added. Remaining limits are explicit: terrain grain boundaries and transient handoff imagery are not uniformly seamless; pressure recovery is demonstrated for globe/surface, not every minimap consumer; active-owner source-fetch feedback has narrower coverage than allocation recovery. Physical iPad/Safari, GPU throttling, thermal behavior and calibrated speedup remain unverified. The normal Ready publisher owns the final combined artifact and served identity.
