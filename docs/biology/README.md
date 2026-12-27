# Growing a forest on Mars

[Watch one spore grow into a connected forest](generations.mp4) · [Use the seed workbench](#breed-a-flower)

![Two branches of living domes surround the residential tower](seven-generations.jpg)

The 82-second film follows a test settlement with two residents, completed biology research and level ground. Only one dome starts planted. The Soil Reclaimer has 32 regolith, and one conveyor carries soil to that first dome. The simulation runs the production, resident and gardening clocks. The camera follows a scripted route. Growth is accelerated and the counters come from the live game state.

| Time | What to look for |
| --- | --- |
| 0:00 | The founder opens. A belt feeds it with soil made from habitat waste. |
| 0:11 | Two branches turn around the tower and grow into 13 domes across seven generations. |
| 0:33 | The two tips close the loop across a 29.1 m center-to-center gap. |
| 0:36 | Kenji uses an 8 m walkway between the residential tower and the upper airlock. |
| 0:40 | Iris enters on foot, then harvests and replants three beds. |
| 0:59 | The camera crosses two shared arches at eye level, then follows the passage between the seventh-generation domes. |

[Walk through the forest](forest-walk.jpg) · [Reproduce the simulation](../../src/tests/features/ForestColony.spec.ts)

### Earlier growth studies

[Watch two buds become full-size domes](budding.mp4) · [Watch the spore flight, passage and garden](living-dome.mp4)

![A living dome with two full-size daughters sharing its canopy](family.jpg)

The clips use game meshes, materials and animations on a staged Martian landscape. Growth is accelerated. The first clip follows a supplied parent and its two daughters, then shows two separately planted domes meeting. The second uses selected growth stages, a gardener on shift and a six-dome settlement.

## From first colony to first harvest

Open **Terraforming & Biology** in the build menu. Use **F** at a station or select it in the **N** construction view to see progress, add supplies and collect samples.

1. **Staff a Biological Research Center.** Provide 5 kW and a housed colonist. An awake resident with enough energy, nutrition and hydration automatically takes research duty. Each staffed center earns one point per powered second. The first Mycelium Culture appears at 18 points.
2. **Plant the culture.** Take the sample, select it in inventory and place a Mycelium Bed on the surface. Feed one water or one soil. Follow the branching filaments and aim at the ground to see local soil quality. At 35% quality, research resumes.
3. **Reclaim soil.** The Soil Reclaimer uses 2 kW. Load regolith by hand or conveyor. A housed, fed and hydrated resident contributes one unit of habitat waste every 24 simulation seconds. The colony shares a 24-unit waste tank. One regolith and one waste become one soil in eight powered seconds.
4. **Grow a living shelter.** Collect the first Dome Spore at 42 research points. Plant it on level ground. Fertile soil speeds growth. The lab resumes work when the shell is half grown. At 70 points and 72% growth, mushrooms, flowers, vines and trees start filling the shell. Three garden plots become available.
5. **Invite pollinators.** When a forest reaches 50%, the lab can finish the final study. At 96 points, fed groves above 65% canopy growth start raising lantern moths. They visit crops, improve food yield and accelerate fruiting. Bloom color and petal count vary across generations.
6. **Harvest a pod.** Aim at a ripe dome and press **E** or use **Harvest spore** in its console. Plant directly from your pack to preserve the lineage. Each new generation inherits pigment, root density and vigor with small variations. The lab can replace a lost starter sample for one soil.

[Growth stages](growth.jpg) · [Ripe pod](fruiting.jpg) · [Inside the forest](interior.jpg)

## Spreading across Mars

**Side buds** grow automatically on clear, level ground. Feed a mature dome with at least 50% forest and 75% health. Each bud stores 24 nutrients over 48 active seconds, leaving at least 12 in reserve. Uncheck **Grow full-size side domes** to pause expansion. The saved reserve remains available.

A parent has two flanks. Each daughter takes over a small lobe, extends to a center 13.4 m away and grows a full shell with its own door, health, garden and produce. One of its lobes faces the parent. With enough clear ground the outward bud keeps growing the chain. Daughters turn toward a route around nearby housing when space allows. The terrain and existing buildings can interrupt a branch.

Once a daughter reaches 72% growth, a mature parent shares up to three nutrients per simulation second with it. The parent keeps 30 in reserve and splits the available surplus between both daughters. Transfers stop at 45 in the receiving dome. Each nutrient can travel one generation per tick. Independent domes that touch share a passage and keep separate food reserves. Dismantling a daughter leaves its slot spent.

**Loose spores** fly when an amber pod ripens. The pod stays available to harvest. A parent can seed up to three soil patches 28–34 m away. Look for a seven-second flight, then 30 seconds of root growth and mushrooms. The patch reaches 6 m in radius and 58% soil quality at the center. Check **Spread** for bearings from the dome center facing out the front door.

[Side bud sequence](buds.jpg) · [Spore dispersal](spores.jpg)

## Joining domes

| Placement | Result |
| --- | --- |
| Centers 12–16.6 m apart | The skins round into a common arch as the shells meet. The shared soil floor opens directly into the other forest. |
| Centers about 26–34 m apart | A clear, gently graded route allows two lobes to stretch across the gap from 72% growth. The ground passage opens at full maturity. |
| Compatible district route within 48 m | Mature domes can enclose an elevated walkway. Other district connections use an upper airlock. |

Point both airlocks away from the seam. Overlapping foundations must agree in height within 18 cm. Multiple joins need space on the rim. The placement readout shows soil quality and the connection type. Automatic growth leaves terrain untouched. Manual placement quotes earthworks and protects existing foundations.

Approach an entrance, pause between the two seals while the outer diaphragm closes, then continue through the inner one. Reverse the sequence to leave. If a dome dies or is dismantled, the surviving walls close.

[Overlapping neighbours](overlap.jpg) · [Long passage](passage.jpg) · [Airlock cycle](airlock.jpg)

## Food, wildlife and health

Supply **soil or water** by hand or conveyor. A soil unit adds 90 nutrients and water adds 36. A supplied forest grows about twelve times as fast as an unfed one at the same soil quality. An enabled mature dome with an empty reserve loses all health in four sols. Feeding before death restores up to one full health bar per sol. Below 25% health the canopy recedes. At zero the skin darkens, crops, moths and pods disappear, and incoming belts stop. Withdraw remaining supplies, dismantle the husk and replant.

Plant a crop for eight nutrients. Tend it once for four more to advance growth by 25 percentage points. Each moth improves crop growth speed by 6%. Harvested food waits if the pantry is full.

| Crop | Base time at full health | Food |
| --- | ---: | ---: |
| Honey caps | 48 s | 1 |
| Sunberries | 105 s | 3 |
| Striped melons | 180 s | 6 |

A mature dome adds one job and, at 50% forest, six recreation spaces. Leave a clear walk of up to 30 m between the exterior entrances to housing and the dome. A resident can visit on a work or leisure shift. Gardeners speed crop growth by 50% while tending. Leave **Let colonists plant, harvest and replant** checked for automatic gardening. A gardener visits each bed in turn, sows faster honey caps when food runs low and replants the crop you chose after harvest. Picked food gets the first free pantry space, even after reloading a save. Clear it to reserve the harvest for yourself.

[Garden and visiting colonist](garden.jpg) · [Colony surrounded by domes](colony.jpg)

## Breed a flower

[Watch Amber lace grow from a cross to a seed-bearing flower](seed-workbench.mp4)

This 27-second demo uses the game’s biology panel in the same test settlement, with scripted input and accelerated growth. The two parent flowers are Coral spire and Moss lace. The lab produces a generation-two Amber lace at 1.31× size with 12 petals and 65% curl. The planted flower yields two packets with those traits.

1. Bring a living dome to 72% growth and study **Forest succession**. Three wildflower beds appear at 25% forest coverage. Keep the dome fed. Healthy plants take about 75 simulation seconds to mature before bonuses from gardeners and lantern moths.
2. Open the dome with **F** or select it in **N**. Under **Flower beds**, harvest a mature bloom for two individual seed packets. Leave two inventory slots free. The flower returns to 55% growth. Colonists tend food crops and leave these flowers for you.
3. Finish **Lantern moths** at 96 research points. Open a staffed, fully powered Biological Research Center at the exterior terminal beside its door. In **Seed workbench**, choose two packets. Try seeds from different beds. Drag the preview to rotate it and scrub from sprout to seed head.
4. Splice with inherited traits using just the two parent seeds, or load soil and spend one unit on each permanent control in order. Size ranges from 0.65× to 1.45×, petal count from 4 to 14, and curl from 0% to 100%. **Splice seeds** exchanges the two selected packets for one new seed.
5. Return to **Flower beds**, choose your packet and use **Replace** on a bed. This spends one packet and eight nutrients. Harvest the old plant first if you want to keep its seeds. When the offspring matures, you can harvest it and use either seed as a parent again.

[Desktop console](desktop-workbench.jpg) · [Phone console](phone-workbench.jpg) · [Exterior terminal](seed-workbench.jpg) · [See the same offspring in the left flower bed](amber-lace.jpg)

The [specimen generator](../../src/models/biology/Specimen.ts) draws the same plant for both views from a saved set of traits. Each packet carries its generation, drawing seed, color, form and dial values. The save contains a fixed number of traits regardless of ancestry. The harvest and splicing loop applies to flowering plants in the three dedicated beds. Wild forest plants, crops, moths and dome spores follow their own growth systems.

## Forest rendering and performance

The floor combines a repeating loam normal map with a per-dome map of paths, beds and contact shadows. Grass uses curved, tapered 3D blades, up to 5,400 per dome in one draw. Distance reduces the active index count between 11 and 29 m. The mesh is released beyond 44 m. This adapts the curved blades and distance-based density ideas in [AMD GPUOpen’s procedural grass article](https://gpuopen.com/learn/mesh_shaders/mesh_shaders-procedural_grass_rendering/) to Babylon’s indexed meshes. On High, light passes through thin leaves more strongly than through their veins. Cutouts keep the leaf edges crisp.

The test below uses the same 13-dome settlement at second 905 in headless Chromium on an RTX 4090, 1600 × 900, High. Each view alternated 80 synchronized renders per setting after warm-up. Readback is included in the median. These measurements isolate the grass in this scene. Actual gameplay cost varies with hardware, terrain and the rest of the colony.

| View | Median without grass | Median with grass | Extra draws | Extra triangles |
| --- | ---: | ---: | ---: | ---: |
| Forest path | 29.75 ms | 30.05 ms | 3 | 50,815 |
| Shared arch | 24.75 ms | 27.45 ms | 4 | 68,695 |
| Aerial | 30.45 ms | 30.15 ms | 0 | 0 |

## Model and checks

The shell is 16.6 m wide and reaches 11.35 m at the crown. The ground opening measures 3.02 m across and 3.3 m high. The elevated deck sits 5.4 m above ground. [DomeProfile.ts](../../src/models/biology/DomeProfile.ts) holds the shape and growth curves. [Union.ts](../../src/models/biology/Union.ts) deforms the actual shell rings and floor vertices on a shared growth clock. A shared texture carries the vein paths and varying skin thickness.

The [union checks](../../src/tests/features/DomeUnion.spec.ts) compare moving rim positions and test walkable clearance. [Budding](../../src/tests/features/Budding.spec.ts) covers nutrient reserves and persistent offspring. [Colony integration](../../src/tests/features/DomeColony.spec.ts) covers conveyors, visits, food and death. Saved Glasshouse Forests keep their existing identifier and operate independently.
