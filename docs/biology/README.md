# Growing a forest on Mars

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

A parent has two flanks. Each daughter takes over a small lobe, extends to a center 13.4 m away and grows a full shell with its own door, health, garden and produce. One of its lobes faces the parent. Feeding the daughter lets the outward one continue the chain. Expansion waits on obstructed or uneven ground. Dismantling a daughter leaves its slot spent.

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

A mature dome adds one job and, at 50% forest, six recreation spaces. Leave a clear walk of up to 30 m between the exterior entrances to housing and the dome. A resident can visit on a work or leisure shift. Gardeners speed crop growth by 50% while tending. Leave **Let colonists harvest and replant** checked to automate picking and, when supplies permit, replanting. Clear it to reserve the harvest for yourself.

[Garden and visiting colonist](garden.jpg) · [Colony surrounded by domes](colony.jpg)

## Model and checks

The shell is 16.6 m wide and reaches 11.35 m at the crown. The ground opening measures 3.02 m across and 3.3 m high. The elevated deck sits 5.4 m above ground. [DomeProfile.ts](../../src/models/biology/DomeProfile.ts) holds the shape and growth curves. [Union.ts](../../src/models/biology/Union.ts) deforms the actual shell rings and floor vertices on a shared growth clock. A shared texture carries the vein paths and varying skin thickness.

The [union checks](../../src/tests/features/DomeUnion.spec.ts) compare moving rim positions and test walkable clearance. [Budding](../../src/tests/features/Budding.spec.ts) covers nutrient reserves and persistent offspring. [Colony integration](../../src/tests/features/DomeColony.spec.ts) covers conveyors, visits, food and death. Saved Glasshouse Forests keep their existing identifier and operate independently.
