# Building across a district

![A tube, a street-level crossing and two shuttle roads between four modular towers](summit.jpg)

For two-way Terr-D traffic and editable road heights, open **N → Roads**. See [Freight roads and tower interiors](../roads/README.md).

Press **N**, select a station in **Manage**, and open **Passages & roads**. Pick a tower, factory or mature dome within 48 m. The distance is measured between building centres. Allow at least 5 m of clear span between doors.

- Choose **Tube** or **Skybridge**. Set each floor independently. Use **1 · Street** for a ground entrance. The doors open when a traveller approaches.
- Adjust **Span rise** up to 6 m and **Road lift** up to 10 m. The side view shows the passage in blue, the shuttle road in amber and the terrain in brown. The vertical marks show where the supports will land. The maximum grade is 24% for walking and 16% for vehicles. If a grade is too steep, try a higher floor on the lower building.
- Select **Apply route**. **Restore auto** returns that pair to automatic routing. At zero road lift, a blocked road can be left out. Check for the “Passage only” message in the preview.

## Building under an existing span

| Before placing a depot                                               | After placing it and reloading                         |
| -------------------------------------------------------------------- | ------------------------------------------------------ |
| ![The middle foreground footing occupies the build site](before.jpg) | ![The post has moved left of the new depot](posts.jpg) |

In this 32 m crossing, the fourth tube support moved from 22.4 m to 25.4 m along the span. The road supports stayed in place. Removing an obstacle frees that space again.

![Route editor showing the blue tube support shifted clear of the original road support](preview.jpg)

The planner first tries nearby positions along the beam. If a utility runs parallel to the deck, an offset column can support it from the side. Wider obstacles can sit between columns, with a limit of 16 m between bearings. The planner checks the height of lower roads and passages, including clearance for the shuttle. It treats fixed structures and utilities as obstacles and ignores moving vehicles.

![A shuttle approaches the opening between the bridge supports](underpass.jpg)

Each 3.52 m station shuttle road has a single lane with white edge markings. One powered shuttle serves both directions, braking at each stop and reversing for the return trip.

## Crossing a hillside

![Two towers at different elevations connected by an arched tube and a raised road](hillside.jpg)

These towers stand 38 m apart with a 6.4 m difference in ground height. The lower tower connects from floor 3 to floor 2 uphill. This crossing uses 1.1 m of span rise and 2.2 m of road lift.

## Going underground

![Inside the buried pressure tube on the same hillside](bore.jpg)

Between two modular towers, select **B1 tube** and **Excavate & connect B1**. Take the lift down with **Page Down** from street level. Walk through both doors and use the other lift to return to the street.

**Excavation is permanent.** B1 replaces the surface passage and road for that pair. Restoring automatic routing leaves the bore in the terrain. Both ends connect 6 m below their respective lifts. The bore needs enough cover and clearance from protected foundations and resources.

## How the crossings were checked

The full-screen views are 1920 × 1080 in-engine captures of controlled saves with the interface hidden. The editor view is from the production build at 1440 × 980. The hillside uses a prepared elevation profile. The depot was placed through the construction menu.

- [Support tests](../../src/tests/features/DistrictSupports.spec.ts) build the upper and lower routes in both orders, check the rendered footings before and after adding and removing depots, and exercise wide and offset openings.
- [Grade tests](../../src/tests/features/DistrictGrades.spec.ts) cover hills, crater rims, building wings, pipes, occupied doors and B1 clearance.
- [Browser tests](../../tests/e2e/modular-tower.spec.ts) build and pay for custom towers, reload the save, then use the lift and player controller to cross each type of passage and check the doors.
