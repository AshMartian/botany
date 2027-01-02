# Structure footprints

Placement, inspection, construction ghosts, expansion clearance and ordinary connection routing share the geometry in StructureBoundaries.ts.

Rectangular machines reuse the measured oriented boxes in StructureObstacles.ts. Round structures keep radial footprints. Modular buildings retain separate occupied components and entrances, leaving empty corners available. Custom foundations retain their polygon. Broad-phase radii include every contour corner.

Assets can set placementFootprint on BuildObject using a rectangle, round shape or concave local polygon in metres. This does not change paid foundation configuration. Babylon yaw maps local +Z toward +X. Small machine dimensions bypass foundation normalization.

Three-dimensional conveyor and physical collision retain the shared height-aware upright volumes in StructureObstacles.ts, including bottom, top and yaw. Imported models should provide measured proxy volumes. STL importing is not implemented.

### Excavation and grading

The drone projects assigned quarry openings as dashed amber polygons and missing ground under supports as solid amber outlines. The placement bar warns before a home relocation releases the old Terr-C plan and resets digging progress. Cancel preserves the plan. Undo and Redo refuse to clear a newer quarry assignment. Driving the machine at a workface or turning it in place keeps the plan. Mined stock, depleted deposits and physical cavities stay with the terrain.

Placement checks the rotated components and a 0.7 m support margin down to 40 m. A foundation pad checks its individual piers. Native construction grading uses the updated terrain grid beyond the vertices supporting a cut. Ordinary digging, settlement history and foreign chart boundaries keep their stricter safeguards. Earthworks can need more space than the structure.

For a shallow pit in the heightfield the preview uses the surrounding lip when the rim is sufficiently even. When a solid cut reaches the supports, **Check fill** measures how much material will restore the affected scoops across all touched sectors. **Fill** spends one Regolith per 4 m³, rounded up, from the pack and enabled local storage. It commits the terrain repair separately from construction so cancelling the preview leaves the repaired ground. A changed excavation invalidates the quote. Mineral-removal history survives filling and digging again. Deep tunnels, active reservations and collapsed ground require a different site.

### Guiding Terr-A

Middle-click open ground in the drone view to walk there. Click the wheel again to replace the destination even during a detour search. Middle-drag still orbits. A dotted path shows the remaining walk. An amber X means the destination was blocked. Pick a nearer point with a clear approach. The route search shares collision and grade checks with ground navigation and yields between small groups of samples. The planner uses the rotated sides of buildings so it can use narrow paths beside long structures. Inspection pans stay camera-only.

The player chooses a site before paying. An accurate oriented outline makes blocked-site correction visible in the world. Inspection remains hover or touch hold. Placement remains select, aim, optional rotate, confirm. Repeat and cancel use the existing controls.

QA uses explicitly funded fixtures with normal player controls. Evidence and reload checks are kept outside commits. These checks are feature acceptance, not fresh-save colony strategy.
