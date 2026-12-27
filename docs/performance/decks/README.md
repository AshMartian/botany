# Building a walkable district

[![Two paid residential towers connected by a glazed tube, with a shuttle road below](district4k.jpg)](district4k.jpg)

This 3840 × 2160 frame comes from the live surface scene with a survey camera and the interface hidden. The six-storey Spire and two-storey Court have a working connection. Two wind turbines supply the district.

## Draw a floor plan

1. Press **N** on the surface. Choose **Structures → Residential Tower → Design floors**.
2. Start with Court, Wing or Spire. Select a floor, choose a room and paint with a click or drag. Each square is 4 m wide. Matching rooms join into a single space. A partition and sliding doors separate different uses.
3. Use **+** to copy the top floor or **−** to remove it. A tower has two to six floors on a 5 × 5 grid. Leave a path to the central lift on each floor. Erasing a supporting bay clears the same position above it. Undo restores the stroke.
4. Choose a skybridge or transport tube and select **Use floor plan**. Click clear ground inside the placement ring and build. The ground footprint determines the price. A ground plan occupies its foundation permanently. Select the finished tower in construction mode and choose **Edit floor plan** to rearrange rooms or change the upper levels.
5. Walk through the street entrance. On the lift pad use the floor buttons or **Page Up** and **Page Down**. The indoor map highlights the current room. Floor 2 serves transit.

![Tower editor with a workshop added on the third floor](designer.jpg)

| On the lift | Under a grow light |
| --- | --- |
| ![Floor selector and indoor map](lift2.jpg) | ![Hydroponic cups and folded foliage](garden.jpg) |

## Cross between buildings

Nearby district stations can connect within 48 m measured between building centres. A route needs clearance, a workable slope and an available wall. The district picks a short network of links, so every possible pair need not be joined. If either endpoint selects a tube, that connection uses a tube. Keep the approach roughly square to a wall.

The wall panel opens onto the span when the route is built. An unused panel stays sealed. Doors respond to nearby residents and player avatars on the same floor. The tube is a walkable glazed passage. The shuttle travels on its own roadway below. Existing fixed shells keep their original interiors and use a short transfer from a lobby stop to a doorway on the span.

| Skybridge | Transport tube |
| --- | --- |
| ![Crossing the skybridge](bridge.png) | ![Crossing a tube](walk11.jpg) |

A garden, bunk room, lounge or workshop changes the layout and fittings. The housing simulation still counts four berths per tower. Room furnishings do not produce resources. Existing classic towers retain their original layouts.

## Rendering and verification

Open **Perf → Rendering quality → High** for full surface detail. Optional supersampling increases internal resolution up to 1.5× on each axis within a UHD pixel budget. Switch it off first if motion becomes uneven. New games land in the temperate survey area. Existing saved coordinates are retained.

The browser test funds the inventory, builds both towers through the editor, remodels one, reloads, then places the avatar on the first lift. It uses the lift and movement controls to cross both types of link and waits for the sliding panels to shut. The contact sheet below shows consecutive rendered frames as the player approaches the first door.

![Nine successive views of the entrance opening](animation.jpg)

```sh
npx vitest run src/tests/features/FloorPlan.spec.ts src/tests/features/FactoryRendering.spec.ts
npx playwright test tests/e2e/modular-tower.spec.ts tests/e2e/factory-line.spec.ts
```
