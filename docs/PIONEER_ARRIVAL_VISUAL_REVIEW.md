# Pioneer arrival: Astra review and revision

Status: implementation and verification in progress. This is not release approval.

At draft `c4037afd`, types, 340 unit tests in 46 files and 30 browser-contract checks passed. The first isolated Babylon diagnostic captured 42 desktop and 18 touch-emulated frames with successful bounded readiness. Its strict console gate stopped on Vite hot-reload WebSocket errors; no gameplay descent ran. The harness now serves its page directly and disables hot reload, preserving real rendering and asset error checks.

Fresh Astra graphics and direction reviews returned **Revise**: additive atmospheric opacity washed out both planets and the terminal plume; a fixed crane crossed the rocket at 3.8 seconds; orbit lines crossed planet discs; and rear thermal materials and exhaust bands needed refinement. At `4acd8ad5`, types and 217 affected unit tests in 24 files passed. The corrected isolated scene passed its strict console/asset gate with 91 captures (55 high, 36 touch-emulated low) on WebGL2/ANGLE RTX 3060. Bound Earth, Mars and environment textures were ready. Astra direction and graphics reviews found the exposure, seated hardware, softened exhaust and rear materials readable. The scripted crane silhouette and a wing/limb tangent remain minor composition issues. These frozen scene captures do not establish gameplay, live UI or physical-device acceptance.

A separate Astra scientific review found correct Hohmann geometry and retrograde Mars burns, but enlarged solar planet symbols obscured the true ship position and the fairing close-up concealed part of the three parking circuits. The next candidate uses true-position planet dots with enlarged offset globe callouts and fits all three circuits into the wide shot. At `caf4eec6`, types and 360 tests in 36 files passed. Assembly03 passed its strict rendering gate with 112 captures (65 high, 47 low). Astra approved the revised orbital presentation: true planetary positions remain distinct from enlarged globes, and the parking sweep contains three complete circuits. Rendered marker bearings agree between sizes within 0.1°. Label/arc tangencies and polar-ice plume contrast remain minor issues. These seeked diagnostic captures still do not prove the actual app overlay or complete playable sequence.

The orbital, payload and graphics audits used GPT-6.3 Astra. Astra also owns the revised vehicle models and cinematic direction. Historical rendered references are the `pioneer-demo-02` captures and recording; those images predate the proposed repairs and cannot establish their success.

## Reference and review method

The user's [Game Development Notion page](https://app.notion.com/p/43ce625817a5812688c7dee230013a52), especially Agent Steering and sections A, B, E and F, supplies the process: measured parts before geometry, staged changes, inspect the hardest few seconds first, freeze a pose and orbit it, then freeze the camera and play the motion. Numerical contact checks complement revealing rendered angles. Bounding boxes alone do not prove clearance between curved parts. Existing game materials, UV scale, quality settings and lighting take precedence over a separate visual style.

This cinematic remains in Babylon.js. The temporary scene must own its environment and effects without reinitializing gameplay globals. Earth uses the credited NASA texture in `public/resources/images/earth/`; Mars reuses existing game maps. The [mass and burn study](PIONEER_ARRIVAL_SCIENCE.md) identifies scientific sources and fictional vehicle assumptions.

## Audit responsibilities and blocking findings

| Astra review | Historical problem | Required result |
| --- | --- | --- |
| Orbital geometry and chronology | Near-vertical ascent, no parking orbit, fixed planets and a sinusoidal transfer disconnected from both planets; capture omitted | Earth insertion and coast, S-IVB restart, escape, Sun-focused Hohmann ellipse, moving planets and a future intercept, Mars capture before survey, deorbit after selection |
| Mass, propellant and staging | Separation times unrelated to fuel use; unclear TMI stage, cryogenic cruise and Mars capture budget | Explicit mass and stage allowances, restart timing, fairing and bus disposal, bounded entry assumptions and a calculated reserve |
| Assembly, graphics and contact | Visible stage gaps, shuttle floating above struts, blocked nozzle interiors, parented discarded stages and a pose reset at release | Measured interfaces, load-bearing collars, nested open interstages, folded wings within a fairing, world-pose-preserving releases and actual per-bell exhaust |
| Camera, effects and sequencing | Cuts conceal attachments, rigid needle plumes, opaque-looking entry bubble, supports extending during the hot phase | Readable holds and reveals, stable reference frames, restrained effects, gear after upright transition, correct skip and lifecycle behavior |

Astra's subsequent vertex audit found that enlarged hardware intersected the Earth parking limb and the Mars periapsis limb. The revised local diagram keeps a pip at the real orbital position and links it to an enlarged craft symbol outside the limb. Captions identify the scale convention. Sampled projected-clearance checks and fresh rendered review remain required; the real trajectory is not displaced to make the hardware fit.

## Required evidence before approval

The single gameplay QA owner should first capture the difficult assembly and release shots at a small render size, then record the integrated flow. Do not substitute seeked diagnostic captures for normal-input gameplay evidence.

- Orthographic front and side assembly, rear axial bell clearance, and exposed mating collar.
- Before cutoff, separation, clearance and ignition from one fixed second angle.
- Fairing opening, both shells clear, secured folded craft, ship release and wing deployment.
- Earth parking circuits, prograde TMI and engine-off coast; solar departure, quarter points and actual future-position intercept; Mars-relative retroburn and closed capture orbit.
- Deorbit only after site confirmation, windward entry glow, upright configuration, native terrain landing, hatch, robot walkout and ordinary movement.
- Low touch quality as well as desktop; skip before release, during release, during terrain preparation and during entry; reduced motion and lifecycle cancellation.

The new unit checks cover orbital geometry, frame-independent sampling, burn chronology, mass budgets, transformed contacts and shell clearance. An independent rendered UI review must still establish caption readability, the single skip action, survey recovery and narrow-screen composition. Physical-device validation remains separate from browser touch emulation.
