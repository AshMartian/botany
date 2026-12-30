# Construction and correction

Use **B** or **Open construction** from the field. Select a design to see the footprint and price. Use **Structures** to switch designs and **Tools** for other modes.

In **Manage**, hover over a building or its label to see its connections. With more than five visible sites, labels fade until you point to a site. A blocked route shows the affected buildings and a suggested fix. On touchscreens, press and hold for a preview, then release to dismiss it. Tap once to open the inspector. On short screens, scroll to the end of the current tab for **Place another** and **Move**.

| Goal | Controls from the current site | What to check |
| --- | --- | --- |
| Produce a Replicator kit | Queue 1 batch → Load 3 Regolith → Take | The kit enters the pack after processing. |
| Use that kit | Place kit → Build | The preview uses the kit and keeps the angle. Check the ground quote for any fill. |
| Repeat a design | Place another → Build | The nearby suggestion is optional. Tap a different point to change it. |
| Correct an existing building | Move → destination → Place here | Keep the site ID and valid links. The charge is 1 Regolith plus any additional fill. Cancel move keeps the original. |
| Move a planned site | Actions → Relocate → destination → Place here | Keep supplied materials. Finish active freight before moving. |
| Correct an edit | Undo or Redo | Check the operation and site name, especially when inspecting a different building. |

## History boundaries

Use Ctrl+Z or Cmd+Z to undo, and Shift with the same shortcut to redo. Ctrl+Y also redoes. Text fields keep their native editing shortcuts. While positioning a regular structure, history controls affect the preview. Finish or cancel the preview to return to site history.

Site history holds up to 32 edits for the current session. A new construction edit clears redo. Buildings, inventory and payments persist across reload. The undo list starts empty after reload.

Undo checks the current site before issuing a refund. Production, deliveries, changed terrain costs, dependencies or an occupied destination can make an edit unsafe. Move can preserve a working machine. A connection that needs more paid sections must be extended first. Vehicle movement and recovery have their own controls.

## Regression check

Run the desktop and touch construction loop with the UI audit configuration.

```sh
npx playwright test -c playwright.ui-audit.config.ts --project=build-loop --project=build-loop-touch --workers=1
```

The test seeds nine Regolith. It builds twice, reverses the move, spends the remaining three on production, places the kit, checks refund and repayment, and reloads. Expect three distinct sites, zero kits and zero Regolith. The touch path interrupts a drag before canceling Move. Selecting a marker must open just the inspector, and its recipe picker must still respond to the next deliberate tap.
