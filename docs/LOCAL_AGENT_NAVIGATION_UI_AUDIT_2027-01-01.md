# Local agent navigation UI audit

**Pass for demonstrated UI paths at b796bdd8.** Independent reviewer
`navigation_ui_review` (`game_ui_auditor`) inspected rendered evidence before
implementation and launched no browser, build, test or game session. The later
programmatic flight-outcome fix changes no UI and requires separate verification.

Evidence root: `/home/ash/.local/share/terraform-qa/hermes-nav-01/`;
`evidence/navigation-03`, `evidence/identity-06`, and
`scratch/controller-n1vgqy/evidence`. Original failed captures remain retained.

## Player interpretation and three whys

| Task | Why now? | Why it matters next | Why retain the step? |
| --- | --- | --- | --- |
| Exact waypoint | Globe picking lacks precision. | Guides travel/surveying. | Occasional Edit disclosure; Enter/blur previews; Set pins the multi-field destination. Another Apply adds no decision. |
| Flight | Distance blocks reaching the corridor. | Enables destination work. | One command with fuel/landing information and explicit consequential-risk acknowledgement. |
| Camera | An angle can hide terrain/shuttle. | Supports spatial decisions. | Reuse native current-mode cycling, without another menu. |
| Callsign | Generic identities impede coordination. | Associates a nearby person with shared work. | Inline field, Enter/blur finish, Escape cancel; no extra Save. |
| Quests | A concrete requirement is needed. | Leads to gathering/crafting. | One Track action; skip active filters and unchanged tracking. |

## Inputs, repetition and recovery

Fixture creation/terrain preparation are excluded. Estimates are distinct from
measured trusted activations. No before/after efficiency claim is supported for
previously unavailable exact coordinates or inline rename.

| Task | First use | Repeat/correction |
| --- | --- | --- |
| Waypoint desktop/touch | Clean path estimated 6 clicks/7 taps, two edits/two Enter keys. Actual fault-inclusive trial: 9/10 activations. | Invalid/cancel: no write. One rejected then one accepted commit. Reopen/return: 3/4 activations. Unchanged controller point: zero UI actions. |
| Callsign desktop | Measured 3 clicks, one edit, Enter/Tab, one delayed reply/write, including peer-list evidence. Resume adds one click. | Cancel/unchanged: zero writes. Failure/retry: one click/edit, Enter twice, one failed/one accepted request. |
| Callsign touch | Measured 5 taps and one edit/write: navigation, menu, field, nearby disclosure to blur, Resume. | Closed-menu failure preserves draft/error. Desktop close/fail/reopen/discard: 6 clicks, edit and Escape. |
| Quests desktop/touch | Measured 4 clicks for new desktop tracking/return; 3 taps for already-tracked touch inspection/return, no Track activation. | No typing, keys or explicit scrolls; locators may bring a row into view. Controller repeat after reload: unchanged, journal closed, zero UI actions. |
| Ground cameras desktop | Source-derived overview: 4–5 clicks, N and drag. Oblique: Center/drag; Done returns to player. | Repeated view preserves camera. Complete trusted-input counts were not instrumented. |
| Flight desktop | Existing waypoint launch estimated 3 activations: Atlas, risk, Fly; then real-time wait. | Unacknowledged risk costs no fuel. Repeated arrival/reload costs no further fuel or waypoint request. Full boarding/return input counts unmeasured. |

Waypoint failure preserves attempted fields and local error beside enabled Set;
normal retry/reopen/reload succeeds on both devices. Callsign pending is read-only;
delayed 503/reopen preserves actionable draft/error. Rejoining retains ID, pack
and name. Desktop flight landed 14 map units from target; reserve changed
30% → 26.4968% → 22.9443% over outward/return travel. Actual controller tracking
survived reload; paused turn-in was rejected. Successful reward turn-in is unproven.

## Visual inventory: Atlas

Desktop 1280×800 and emulated touch 390×844.

| Row | Evidence | Decision/proposed layout |
| --- | --- | --- |
| Text | Warning 10 words/two lines; empty-network copy 13 words/two lines. | Keep warning; existing empty copy could become “No saved structures.” |
| Button size | 44px high; Set 100px wide, Inspect 120px. | Keep compact touch areas, adjacent Inspect/Set. |
| Stacks | Three existing network toggles across rows. | Separate booleans remain; occasional Surface network group could collapse. |
| Navigation | Two header actions/two destination commands; Return visible. | Destination → coordinates/Edit → Inspect/Set. |
| Space | Header 97px desktop/70px touch; touch globe 300px; fields add ~76px. | Keep optional editor/one sidebar scroll region; collapse existing optional network detail before adding space. |
| Noise/reuse | Existing disclosure pattern; inline Set replaces full-width row. | No new panel/confirmation layer. |

## Visual inventory: Mission menu/callsign

| Row | Evidence | Decision/proposed layout |
| --- | --- | --- |
| Text | Short label/status/one-line retry error; existing menu subtitles add explanation. | Keep new copy; shorten existing subtitles later. |
| Button size | Field/Copy 44px; menu actions 46px; old Atlas tile 80px desktop/98px touch. | Keep field; flag old touch tile above 88px threshold. Remove subtitle before resizing. |
| Stacks | Seven existing global actions. | Existing density debt; consider grouping occasional utilities under Settings. |
| Navigation | Travel/reference/settings/exit have similar weight. | Existing hierarchy follow-up; keep Atlas, Quests, Resume and exit direct. |
| Space | Busy touch peer list still exposes Resume/Return. | Inline edit fits without another screen. |
| Noise/reuse | No duplicate dialog/Save/Apply; optional nearby disclosure. | One field, pending/error below. |

## Visual inventory: Peer names

| Row | Evidence | Decision/proposed layout |
| --- | --- | --- |
| Text | Case preserved, 14px/18px; tested names one 24px-high line. | Keep normal spacing; maximum-length live labels untested. |
| Button size | Labels/leaders capture no pointer input; old touch Jump 64px. | Names stay noninteractive; movement target retains motor allowance. |
| Stacks | Each client sees one peer; three-plus peers untested. | Keep local labels; density unverified. |
| Navigation | No new navigation/focus stops. | Peer list behind mission disclosure. |
| Space | Head gaps 8.212/8.268/7.622/8.132px; no head/self/reticle overlap. | Detachment resolved; fixed gap with bounded horizontal movement. |
| Noise/reuse | Desktop-far leader 61.78px across ~50px gap, endpoint ~0.5px from head. | Connector only when displaced; reuse post-render projection; hide if no safe slot. |

Old touch names floated ~200–250px above peers and inherited uppercase/wide
spacing. SharedView/SharedNameLayout repair attachment/typography using actual
projected suit bounds. Review also found the first crowded fallback could cover
the reticle; it now hides instead. Five layout regressions and actual near/far
rendered-head geometry passed in run 06.

## Visual inventory: Quest journal

| Row | Evidence | Decision/proposed layout |
| --- | --- | --- |
| Text | Old shovel description 24 words/two desktop/three touch lines. | Existing prose debt. Suggested: “Gather 2 Iron, craft a Survey Shovel, then wield it from Inventory.” |
| Button size | Actions 44px; two-line tiles ~55px desktop/51px touch. | Keep title plus meaningful progress/reward state. |
| Stacks | Catalog/four filters. | Player-opened reference material earns browsing; optional guidance disclosed. |
| Navigation | Two pages and four filters are distinct hierarchies. | Pages, filters/search, selected objective; no extra row. |
| Space | Header ~59px desktop/53px touch; touch list/detail separate; Close visible. | Requirement/Track before recipe explanation. |
| Noise/reuse | Existing journal/guide reused; Iron in progress/requirement/availability. | Preserve distinct meanings; reduce repeated prose later. |

## Visual inventory: Ground overview/oblique

| Row | Evidence | Decision/proposed layout |
| --- | --- | --- |
| Text | Four-word “Choose Structures to begin.” plus telemetry. | Keep short readout; no camera prose. |
| Button size | Toolbar/camera controls 44px. | Keep existing controls. |
| Stacks | Zoom/pan/orbit support frequent adjustment. | Direct access; help on demand. |
| Navigation | Manage, Structures, Tools, Done. | Stable Done; no new mode strip. |
| Space | Toolbar 56px/~7% desktop height; terrain visible. | Preserve work area/corner overview. |
| Noise/reuse | Existing construction camera. | No duplicate component. |

## Visual inventory: Pioneer views

| Row | Evidence | Decision/proposed layout |
| --- | --- | --- |
| Text | Short status/numerical readings; transition title/brief detail. | Fuel/state/action together. |
| Button size | Ship controls 44px. | Direct touch-sized controls. |
| Stacks | Two-by-three command grid/paired throttle actions. | Distinct frequent decisions earn direct access. |
| Navigation | One native View control cycles Orbit/Top/Chase. | Current view on control; no second picker. |
| Space | Flight panel ~238px at 800px; ship visible above. | Instruments earn grouped space. |
| Noise/reuse | Native flight/cameras reused. | No duplicate cinematic/HUD. |

## Coverage and residuals

Pass covers exact waypoints, demonstrated desktop flight/cameras, callsign edit/
labels and quest observation/open/track/close. Run 06 completed in 46.2 seconds
with types, five layout tests, failure/reopen/reconnect, rendered geometry and input
receipts. Run 03 records three navigation passes and a declared touch-controller skip.

Successful quest reward turn-in, quest-save-failure recovery, physical touch/soft
keyboard, touch flight/controller, three-plus-peer density, maximum-length live
labels and model-selected naming remain unverified. Fixtures establish UI behavior,
not model choice/funded strategy. No building Move, world undo/redo or live
placement-preservation acceptance was added. Helpers statically refuse active
placement rather than cancel it.

The first view stays the playable world: current objective, relevant target,
attached peer identity and clear reticle/movement. Atlas, journal and identity
detail open on demand. Existing subtitles/utility stacks are follow-up density
work, distinct from this repaired navigation interaction.

## Supplemental review: optional canvas

**Pass at d5993121, including 36c19b53.** The same independent reviewer inspected
the guard and run 08's four rendered near/far captures. Missing rendering
infrastructure had blocked shared setup; retaining persistence enables room play;
guarding optional projection adds no player input or screen space. Room binding,
hydration and refresh remain active without a canvas or ResizeObserver.

Types, all 34 RoomGameplay cases, five name-layout regressions and identity
(45.9 seconds) passed. Actual head gaps were 7.55/7.98/8.13/8.21px. Names remained
14px with 24px-high labels, clear of self/reticle. The displaced desktop-far name
used a 68.31px noninteractive leader satisfying head attachment. Rename counts
remained 3 clicks/5 taps; quest counts 4 clicks/3 taps with no redundant Track.
Cancel, unchanged, delayed failure, reopen/retry/discard and reconnect still passed.

| Inventory row | Supplemental evidence | Decision/layout |
| --- | --- | --- |
| Text | Same short case-preserving names/feedback. | Keep; no added explanation. |
| Button size | No control/hit-area change; names noninteractive. | Existing controls. |
| Stacks | One peer per tested client; no new stack. | Keep; three-plus density unverified. |
| Navigation | No new navigation, focus stop or pointer capture. | Existing detail triggers. |
| Space | Approximately 8px attachment and bounded horizontal shift. | Protect reticle/movement. |
| Noise/reuse | Same helper and conditional leader. | No new container/component. |

No further UI repair is required for this supplement. All residual coverage
limits above remain applicable.
