# Pioneer boarding UI audit · 31 December 2026

**Pass.** Independent Astra game_ui_auditor reviewed source, new files, input/position reports, captures and video from the sole QA owner. Prepared fixtures pioneer-board-flat-02 (1280×800) and pioneer-board-slope-02 (844×390 touch emulation) each passed 45/45 checks through normal controls. Hardware touch and shared rooms were not tested.

## Three whys and interaction counts

| Task              | Immediate blocker, next outcome, reason for input                                                                                      | Before → revised                                                                                                                                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Walk in           | Stairs must lead inside; the hatch enables flight; supported inward crossing expresses intent without a button.                        | Walking previously could not board. From aligned z≈7.8: three W holds plus a final hold, or two touch drags plus a final drag; zero action clicks/taps. Transition 0.37/0.32 s. Segments are QA sampling, not mandatory repeated gestures. |
| Explicit boarding | Recognize the vehicle; guided boarding avoids precision walking; reserve, cost and remedy belong in sight, instructions in disclosure. | Previously one proximity-panel click from any heading. Now look/walk to front stairs, then one F or tap; 3.75/3.72 s to cockpit. Details take one input each to open/close.                                                                |
| Refuel            | Finite gas limits flight; cost informs gathering; one deliberate command buys one batch.                                               | One E or tap when aimed. Missing Methane appears at 30%, no deduction or dismissal. Paid revised-UI acceptance is separate from these unfunded fixtures.                                                                                   |
| Cancel/retry      | Guided travel may be unintended; Cancel restores control; retreat and renewed approach show fresh intent.                              | F then Escape or Board then Cancel: two inputs. Recovery sampled at 1.3 s; short retreat then physical approach, no further command.                                                                                                       |
| Exit/resume       | See position and direction; descent establishes the ground location; automatic return avoids another mode toggle.                      | Previously immediate Exit. Now one click/tap plus 6.79–7.02 s walking to z9, three exits/device, no reentry. Movement and reload preserved position, fuel and anchor.                                                                      |

No scrolling, typing, manual save or confirmation screens in these journeys. Save/Apply, building Move, placement and history do not apply.

## Ground target and common actions

Dimensions are screenshot estimates except the CSS 44px disclosure hit area.

| Inventory   | Evidence                                                                                                                               | Keep/change                                                        | Layout                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------- |
| Text        | Four-word identity/reserve, two commands, three-word blocker, two-word failure. Cost two desktop lines; optional six-word instruction. | Keep; grouping “4 Oxygen” is optional polish.                      | Price under Refuel, instructions in details. |
| Buttons     | Info ≈18px inside 44×44; touch rows ≈250×47 versus navigation 52×44.                                                                   | Keep shared alignment and two-line disabled state.                 | Two stable targets, no vehicle tiles.        |
| Stacks      | Two commands and a disclosure.                                                                                                         | Keep direct; menus add a tap per refill.                           | Board then Refuel.                           |
| Navigation  | Three top peers, no added tabs.                                                                                                        | Keep.                                                              | Build/map/menu remain separate.              |
| Space       | Desktop upper chrome ≈171/800px, touch ≈45/390px; right dock ends near y158.                                                           | Keep route clear.                                                  | Card beside reticle, touch actions right.    |
| Noise/reuse | Duplicate parked panel gone; price and remedy visible.                                                                                 | Keep MachineGlance, CrosshairTooltip, WorldBuildIcon and feedback. | One readout per target.                      |

## Stair transfers

| Inventory   | Evidence                                                                   | Keep/change                           | Layout                         |
| ----------- | -------------------------------------------------------------------------- | ------------------------------------- | ------------------------------ |
| Text        | Two-word status/action, repeated PIONEER removed.                          | Keep.                                 | Status then inbound Cancel.    |
| Buttons     | Cancel ≈228×44 →125×44 on touch.                                           | Keep content fit and full hit height. | Compact face.                  |
| Stacks      | One inbound action, none outbound.                                         | Keep direct.                          | No menu or Close.              |
| Navigation  | Ground HUD and cockpit controls hidden.                                    | Keep.                                 | Transfer controls only.        |
| Space       | Inbound ≈147×91, outbound ≈120×47 upper right; robot visible along stairs. | Keep; closer framing optional.        | Show hatch-to-ground route.    |
| Noise/reuse | Shared ShipPanel/dock, no overlapping minimap or large caption.            | Keep.                                 | Restore walking HUD afterward. |

## Cockpit and return

| Inventory   | Evidence                                                        | Keep/change                                        | Layout                           |
| ----------- | --------------------------------------------------------------- | -------------------------------------------------- | -------------------------------- |
| Text        | Four readings, waypoint cue, Exit ship.                         | Keep.                                              | No boarding explanation.         |
| Buttons     | Desktop ≈112×44; touch largest ≈98×44, Exit ≈76×44, axes 44×44. | Keep.                                              | Preserve hit areas.              |
| Stacks      | Six commands, two throttle shortcuts, three paired touch axes.  | Keep distinct time-sensitive controls direct.      | Commands separate from attitude. |
| Navigation  | One touch command row, paired desktop grid, no tabs.            | Keep.                                              | Exit at right edge.              |
| Space       | HUD ≈179/390px touch, ≈235/800px desktop.                       | Keep simultaneous instruments; ship visible above. | No ground controls added.        |
| Noise/reuse | FlightHud replaces walking UI, returns control after descent.   | Keep.                                              | No parallel vehicle panel.       |

## Recovery and limitations

Rendered evidence covers side miss, blocked approach, partial retreat, facing away, missing gas, Escape/touch cancellation, physical retry, repeated exits and walking after reload. Under-hull rejection, wall occlusion, one-shot paid command dispatch, slow pending command, stale owner and Cancel during a delayed save have source/test coverage; reviewer did not personally execute those tests. Controller operation, portrait fit, physical hardware and keyboard focus return remain coverage limits. The paid-UI addendum below closes funded spending and persistence.

First view: identify Pioneer and reserve; expose disabled “Approach front stairs” and refuel cost immediately. Walk into the hatch or deliberately Board. Keep only Cancel during inbound traversal. Exit shows the path and returns walking. No extra confirmation is warranted.

## Paid interaction addendum

**Pass.** Astra independently reviewed pioneer-board-paid-02 at 844×390: 14/14 checks passed. The fixture supplied 4 Methane and 16 Oxygen. Holding E for 2.517 s bought one batch (30%→40%, pack 3/12); a 2.550 s touch hold bought one more (50%, pack 2/8). Neither release charged again. Reload retained 50%, 2 Methane, 8 Oxygen and no pending receipt. This is prepared spending/persistence evidence, not fresh production. Refuelling did not save the intervening walk position; reload used the original saved spawn. Boarding exit checkpoints were verified separately. Actual writes completed before the 185–187 ms probes, so slow pending feedback remains unit-tested only. The previous visual inventory and hardware limits still apply.
