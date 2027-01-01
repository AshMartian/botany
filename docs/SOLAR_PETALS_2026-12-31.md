# Solar petals

The Solar Array is an eight-blade mechanical flower, with two articulated
teardrop sections per blade. Open cells face the local sun; folded metal backs
form a protective bud. A telescoping spindle supports the cap throughout motion.
Inner and outer section wipers run two out-and-back cycles inside the night shell.
The status beacon stays on the fixed pedestal, clear of every petal pose.

`SolarArray.solarOperation` is the common policy for power dispatch, placement
estimates, operating status and presentation. Clear-day output retains the prior
12 kW peak, elevation curve and airborne-dust attenuation. Exposure tapers near
the horizon and between 55% and 75% dust; a fully sheltered array produces zero.
Cleaning has no resource reward or artificial immunity to airborne dust.

The gimbal follows the same local solar basis as terrain lighting, converts into
each building's rotated frame and limits tilt to about 55 degrees. The circular
1.8 m build radius is unchanged. Conservative obstacle bounds reserve the full
swept head. Geometry is shared between repeated sections, hinges and wipers and
between placed arrays; the industrial copier preserves nested mesh instances.

Motion consumes elapsed simulation time. Pausing the array stops generation
immediately; the visual shell takes up to five simulated seconds to park. The
inspector reports Opening/Closing during that transition. Global clock stops
cannot produce indefinite cleaning or motion. Reload reconstructs the safe target
pose from local weather and enabled state; sub-frame transition continuity is
intentionally not persisted. Preview models remain representative open flowers.

There is no new player setting. The immediate decision is whether this array
should contribute power; the next useful result is generation or safe parking.
Existing Operate, Generation/dust values and Pause/Resume express that decision.
Tracking, folding and cleaning add zero player inputs. From an already open
inspector, recorded desktop parking requires one activation and no Apply.

## Verification status

Implementation and review are in progress; publication is not yet claimed.
Heavy validation paused during coordinated Ashbox resource recovery.

- Combined source before the final normal/beacon corrections: TypeScript passed;
  six relevant test files passed 31 tests. New checks cover geometry reuse,
  outward shell normals and fixed beacon placement; rerun pending admission.
- Frozen-source desktop-r2: Pass, 14 checks, zero page errors. Ordinary funded
  placement paid once and rotated an array; differently rotated siblings faced
  the same sun. Parking closed one shell and stopped its generation while its
  sibling stayed open; resume and reload retained the site and payment receipt.
- Independent interim UI review: Unverified overall. Desktop readout and direct
  toggle have no demonstrated blocker. Final touch, shader-ready repaired
  closeups, cleaning cutaway and rendering measurements remain pending.
- Earlier visual fixtures exposed a floating cap and missing outer wiper. These
  are repaired. Pre-shader, load-timeout and optimizer-reload attempts remain
  failed/preliminary evidence, not acceptance passes.

Evidence root: `/mnt/sammy/qa/solar-petals/`; normal-input trials currently remain
in this task's `playtest-results/colony/`. Retain every attempt before cleanup.
Fixtures declare funding, terrain and optional initial saved clock. Fresh-save
strategy claims and physical-device FPS are not established by these trials.
Actual sunset/dawn scenarios are prepared to run with real time after their
initial setup; no clock replacement or injected ticks are permitted during play.

The separate [Terr-C animation critique](TERR_C_ANIMATION_CRITIQUE_2026-12-31.md)
records a Revise verdict and phase-by-phase repair/validation process. The solar
work does not claim those excavator animation repairs.
