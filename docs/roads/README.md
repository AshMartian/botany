# Freight roads and tower interiors

[Dispatch trucks and build roundabouts](logistics/README.md) · [Watch the freight run](freight.mp4) · [Station passages and shuttles](../transit/README.md)

![Two automated haulers passing on a raised bend, carrying regolith and copper wire](bend.jpg)

## Draw a road

1. Press **N → Roads**. Drag from A to B or tap twice. Use the **+** at a junction to extend a road. Drag either endpoint to adjust a new stretch.
2. For a straight bridge, adjust **Bridge rise**. For more control, tap the map between the endpoints to add a waypoint. **+ Waypoint** divides the longest leg in half. The first waypoint takes over the bridge rise.
3. Drag a numbered handle to move it. Tap a number on the map, in the panel, or on the side profile to select that point. Choose **Straight** for straight runs with a short turn, or **Curved** for a sweeping bend. Set **Point rise** in 10 cm steps. Different points can have different settings.
4. Check the blue deck against the brown ground in the side profile. The amber dot marks the selected waypoint. The vertical bars show supports. Rise adds height to the surveyed road, so zero can still bridge a hollow. A warning about grade means you need a longer ramp or less difference between heights.
5. Check the concrete and iron cost, then choose **Build road**. **Edit road** lets you select a built stretch to reshape between its existing junctions. You can reuse its materials. **Undo** and **Reset** affect the draft. Removing a built section gives no refund.

![The road editor and side profile with the second point selected](profile.jpg)

You can place up to ten waypoints per stretch. The road must fit a 9 m cross-section and stay within a 22% grade. Stretches run from 10 to 120 m, with extra space needed at junctions. Rise ranges from 0 to 10 m where the slope allows. Pan with **WASD**, the arrow keys or a right drag. Middle-drag to orbit and scroll to zoom. See the [drone controls](../construction/README.md) for touch gestures.

## Run traffic

- Cross two surface roads or add a third approach to make a roundabout. Connect up to six arms at least 40° apart. Haulers keep right and yield to traffic on the circle. To cross without connecting, raise the upper road and check the clearance across both lanes.
- Leave about 7–18 m of clear ground from each end to the dock. The short tapered ends connect the pavement to the soil. The hauler needs enough space to turn and load.
- Choose **Manage** and select a Terr-D. Choose **Autopilot** for queued recipes, or **Set route** for a repeating run. Pick a stocked source, a destination with space and a resource. Choose **Save route**. Assign a second truck in the opposite direction to use both lanes. The trucks use suitable connected roads automatically and can drive off-road when needed. The 80 m operating range still applies.
- Wait until a truck clears an occupied span before you lower or remove it. If you build underneath a raised road, the support survey looks for clear footings alongside the obstruction.

![Live freight traffic at a flyover and a surface roundabout](junction.jpg)

## Remodel a residential tower

1. Open **N → Structures → Residential Tower → Design floors**. For an existing custom tower use **Manage → Edit floor plan**.
2. Choose a floor. **Rooms** controls the outline and bays. **Interiors** opens the top-down plan for that floor.
3. Select **Wall** and drag or tap two grid points. With **Move**, drag the middle to shift a wall or pull either end to resize it. **Door** adds or removes a sliding door on a wall at least 4 m long. Keep the lift and amber landings open.
4. Open **Room kits**, choose Lounge, Bunks, Workshop or Garden and tap a bay. This replaces the furnishings in that bay. Use **Objects** to add individual pieces. Furniture snaps every 25 cm. Drag to move, use **Rotate** or **R** to turn, and use **Delete** to remove a selection. Undo and redo work across edits.
5. A striped area needs a path to the lift. Fix it before saving. Choose **Use floor plan** for a new tower, or **Save rooms** for a remodel. Furniture is included in the tower cost and doesn't add crew capacity. B1 stays reserved for underground transit.

![Top-down tower editor with a furnished lounge, bunks and grow beds](studio.jpg)

![The lounge after saving and reloading the tower](lounge.jpg)

## Reproduce the checks

The freight footage uses two saved, graded test plots with pre-supplied depots and trucks. The construction map and hauler orders use the game controls. The camera follows the simulation at 30 frames per simulated second. The first shot shows opposite loads on the curve. At 7 seconds two trucks meet over the lower street. At 12 seconds the view moves to the roundabout so you can watch the second truck yield and enter.

- [Freight workflow](../../tests/e2e/freight-roads.spec.ts) builds a curve, rejects an excessive rise, edits individual points, undoes a deletion, reloads, and verifies deliveries across the raised deck in both directions.
- [Tower workflow](../../tests/e2e/tower-interiors.spec.ts) places a kit, tests blocked access, redraws a wall, moves furniture, saves the tower and checks the restored interior on foot.
- [Driving tests](../../src/tests/features/RoadDriving.spec.ts) exercise opposing loads, reservations at circles, overlapping bridge traffic, slope transitions and interrupted routes.
