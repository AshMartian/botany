# Structure footprints

Placement, inspection, construction ghosts, expansion clearance and ordinary connection routing share the geometry in StructureBoundaries.ts.

Rectangular machines reuse the measured oriented boxes in StructureObstacles.ts. Round structures keep radial footprints. Modular buildings retain separate occupied components and entrances, leaving empty corners available. Custom foundations retain their polygon. Broad-phase radii include every contour corner.

Assets can set placementFootprint on BuildObject using a rectangle, round shape or concave local polygon in metres. This does not change paid foundation configuration. Babylon yaw maps local +Z toward +X. Small machine dimensions bypass foundation normalization.

Three-dimensional conveyor and physical collision retain the shared height-aware upright volumes in StructureObstacles.ts, including bottom, top and yaw. Imported models should provide measured proxy volumes. STL importing is not implemented.

Terrain preparation, excavation protection and suit clearance retain their conservative circles and existing errors. Earthworks prices and blend skirts are unchanged. A structure footprint shows occupied geometry, while terrain preparation can require more space.

The player chooses a site before paying. An accurate oriented outline makes blocked-site correction visible in the world. No additional input is introduced. Inspection remains hover or touch hold. Placement remains select, aim, optional rotate, confirm. Repeat and cancel use the existing controls.

QA uses explicitly funded fixtures with normal player controls. Evidence and reload checks are kept outside commits. These checks are feature acceptance, not fresh-save colony strategy.
