# Growing a forest on Mars

[Watch a region turn green from orbit](regional-forest.mp4) · [See how forest simulation scales](#regional-forests) · [Grow a tree outdoors](#grow-a-tree-outdoors) · [Compare the glasshouse lighting](sunlight.html) · [Walk through both forests](sunlight.mp4)

[Watch one spore grow into a connected forest](generations.mp4) · [Cross a tree with a vine or mushroom](hybrids.mp4) · [Plant a grove](#plant-a-grove) · [Compare growth around obstacles](growing-space.mp4) · [Watch vines climb](vines.mp4) · [Breed a glowing hybrid](encyclopedia.mp4)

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

Once a daughter reaches 72% growth, a mature parent shares up to three nutrients per simulation second with it. The parent keeps 30 in reserve and splits the available surplus between both daughters. Transfers stop at 45 in the receiving dome. Each nutrient can cross one seam per tick. Independent neighbours and grown daughters can also send help if they have more than 45 nutrients and a joined dome has less than 30. Dismantling a daughter leaves its slot spent.

### Protect the network

Open **Root network** in a living dome to see every connected shell, its health and its root integrity. Domes join the network when their shells meet, even if planted separately. A severed or dead bridge splits the network. Family history stays intact.

Keep digging tools away from the upper 3 m of ground within 12 m of a mature dome’s centre. Young roots follow the expanding shell. Check the **Risk to living roots** warning when digging. The deck stays protected, but tunnelling underneath or cutting into the skirt can harm more than one dome. Each cubic metre of fresh ground removed in a root zone costs that dome one percentage point of root integrity and half a point of health. Cutting empty space again does no further damage.

At zero integrity a dome loses its nutrient connections. An unfed mature dome with severed roots withers four times as fast. Supply soil or water directly while it is alive. A full sol with nutrients restores the entire mat. At zero health all planted specimens in the dome die. Seeds in your inventory and harvested produce survive.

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

## Grow a tree outdoors

[Watch a field grow, fruit and dry out in 27 seconds](hardiness.mp4) · [Inspect the lab preview](hardiness-lab.jpg) · [Open the family view](pioneers.jpg) · [Look up into the branches](curved-forks.jpg)

![A fourth-generation fruit tree growing beside a Moss Seeder on Mars](outdoor-harvest.jpg)

1. Finish **Surface mycelium** at 18 research points. Pack **Dawnthread spores** at a staffed, powered Biological Research Center for one water. The lab also offers **Frostveil moss** for breeding. The construction culture for a Mycelium Bed remains a separate item.
2. On a powered Moss Seeder, choose **Spray spores** for one water. Dawnthread has 99% hardiness, grows on bare regolith and needs 6% moisture. Keep the bed watered. Each unit covers 90 simulation seconds. A reserve holds up to 12 units. Piping in two litres primes the bed, earns 10 XP and extends the reach of each watering from 24 to 32 m. It also slows drying when the power or reserve runs out.
3. Select Frostveil to compare its requirements with the local readings. It has 91% hardiness and needs rooted mycelium, 18% soil and 24% moisture. The initial spray supplies the first watering. On cold starting Mars, one spore packet and three waterings reached the soil threshold in about 3½ minutes in our test. Automatic fungal reproduction leaves half the plot free. **Spray seed** to introduce moss. Living green cover contributes to atmospheric conversion. A half-covered field qualifies as mature for a nearby Atmosphere Exchange.

[See the bare site](bare-regolith.png) · [See the same bed after 210 seconds](spore-bed.png)

### Breeding for the surface

1. Complete **Lantern moths** to splice other growth habits. Try a tree as Parent A and a moss–mycelium hybrid as Parent B. Cross the resulting tree with another packet of the hybrid. The lab shows the new hardiness, soil and moisture minima, temperature and pressure ranges below the rotating preview. Check these before spending either packet. The encyclopedia keeps them with the lineage.
2. At **Bio level 7**, take the tree to a suitable field. In this example the fourth generation has 92% hardiness and needs at least 33% soil. It tolerates the starting daily low of −70 °C and 0.61 kPa. Imported air, carbon storage and solar mirrors change which species can live here. The daily low is seven degrees below the local air reading. The game uses the seeder as the sampling point for its whole field.

### Beyond the sprayer

The seeder helps nearby ground hold moisture. Sprays taper with distance. After the air warms and thickens, local ice lenses help sustain wild growth. Richer soil holds more moisture. A depleted lens provides no support. Sampling the remaining ice helps predict growth without drawing extra water from the colony's inventory.

Underground mycelium gradually conditions soil where it spreads. On the survey map its advancing edge is pale ochre. Moss follows in green where its own tolerances permit. The fungal network remains underneath. Mature plants can disperse outside the watered area, but a new seedling needs a little more moisture than a surviving adult. Favourable sites spread faster. After **Forest succession**, a moss mat with at least 45% soil can recruit taller plants if local conditions and research permit. Flowers and fungi need Bio level 3, vines need level 5 and trees need level 7. A hardy workbench strain can colonize suitable ground directly. The encyclopedia records up to six generations of variation per wild lineage.

In a [one-hour simulation](../../src/tests/features/Wilderness.spec.ts) on warm Mars, we planted spores at a primed seeder, optionally added moss at four minutes and removed the seeder at twelve minutes. All three runs used the same location, research, heat and air pressure. These are estimated populations for this site.

| Local water | Planting | Living wild stands | Wild plants | Trees included |
| --- | --- | ---: | ---: | ---: |
| Depleted lenses | Spores and moss | 0 | 0 | 0 |
| Undisturbed lenses | Spores alone | 70 | 748 | 0 |
| Undisturbed lenses | Spores and moss | 72 | 851 | 84 |

Mycelium builds soil up to 68% quality in the managed field and 74% in wild stands. Withering returns nutrients up to 100% quality. In a managed plot, a fully grown pioneer adds nine percentage points, a tree adds 24 and other plants add 14 to the four-metre square beneath their roots. Smaller plants give less. Wild stands recycle litter across the stand, weighted by population and growth. Excavating either kind of ground recovers soil.

### Regional forests

[Watch the earlier regional timelapse](regional-forest.mp4) · [View the woodland](wild-forest.jpg)

This historical stress test predates local water limits and the spore-first progression. Its population and performance figures describe that earlier build.

The recording starts with one Frostveil packet at Bio level 7. The tank empties after 90 simulation seconds. At 0:11 the camera switches to the orbital atlas and the recording releases all individual wild plant meshes. The white dot marks the colony. At 0:20 the camera descends over the grouped canopy, then enters the trees on foot.

The run uses the game's atmosphere, forest, atlas and plant renderers with accelerated clocks, scripted cameras and staged terrain. Two solar mirrors and two air terminals receive continuous operating credit. Their resource supply chain is omitted. The numbers are specific to this colony and placement.

| At 71 minutes 40 seconds | Result |
| --- | ---: |
| Chunks reached | 112 |
| Occupied stands | 5,697 |
| Estimated wild population | 119,142 |
| Estimated trees included | 25,238 |
| Regional forest JSON | 137,996 bytes |
| Complete biology JSON including the shared species catalog | 147,177 bytes |
| Individual plant instances in the final high-quality view | 606 |
| Distant groups sharing one canopy mesh | 431 |

The complete biology object survived an IndexedDB write and read unchanged. In a separate 64-second sample starting at this point the atmosphere and outdoor simulation averaged 1.56 ms per simulated second, with a 95th percentile of 2.4 ms. This local Chromium measurement excludes rendering, storage and the other colony systems.

#### What the game saves

- A terrain chunk spans 128 m. Its 8 × 8 grid of 16 m stands follows the surface. The game stores only occupied or previously enriched stands. A stand holds two populations, a pioneer mat and a taller layer, across up to sixteen four-metre root sites.
- Each record uses 18 bytes, encoded as 24 characters in the JSON save. It stores the stand index, an underground network flag in a spare bit, fertility, a 16-bit clearance mask and the two populations' species IDs, ages and health. A full chunk uses 1,536 characters plus its key. The encyclopedia holds each strain's genes once. Individual managed plants, dig remainders and precise local compost remain separate.
- During active play, each second advances a different group of chunks by 16 simulation seconds. Local climate, moisture, available soil, research and a deterministic shelter field control survival and recruitment. Wind carries descendants into neighbouring stands. Camera position never drives succession. The shelter field uses world coordinates so no terrain mesh has to be loaded.
- The old 384-cell ceiling is gone. CPU and save size still increase with the number of occupied stands. Offscreen populations are estimates. The game preserves their dominant strain and growth phase. It does not track each wild tree's exact history. On migration the oldest living strain in each layer leads the stand, other discoveries stay in the encyclopedia, and the fine soil records survive. Individual wild plants can move on this first conversion.

#### What the client reconstructs

| Quality | Individual plant range | Grouped canopy range |
| --- | ---: | ---: |
| Low | 14 m | 84 m |
| Balanced | 27 m | 152 m |
| High | 40 m | 245 m |

These are nominal distances to stand centres. The transition to grouped trees varies by up to 7 m between stands, and the outer edge fades. Balanced and High show detailed growth and fruit within 9 m. Farther away, strains share instanced meshes, then a whole stand becomes one canopy instance. The atlas and terrain use stand coverage. Adjacent terrain tiles share an interpolation border. The generated colour layer stays out of the persisted terrain edit queue.

Two disposable caches hold up to 192 decoded chunk payloads and 2,048 summaries. Deterministic world coordinates reconstruct root locations after travel or reload. The tests in [ForestGrid.spec.ts](../../src/tests/features/ForestGrid.spec.ts) exercise eviction, regional saves, old save conversion, map projection, climate loss and tile seams. [Wilderness.spec.ts](../../src/tests/features/Wilderness.spec.ts) covers a complete growing colony after removal of its seeder.

#### Earlier field study

[Watch the original 35-second run](wild-forest.mp4)

This earlier capture used the original individual-plant simulation. The recording follows 56 minutes and 40 seconds of accelerated gameplay in a staged Bio level 7 colony. The lab made one packet and the seeder sprayed it once. The camera follows a scripted route over level terrain. Two air terminals and two solar mirrors receive continuous operating credit for the climate simulation. The recording skips their resource supply chain. Plant counts, soil readings and the changing atmosphere come from the game.

| Film time | Observation |
| --- | --- |
| 0:04 | The tank empties. The first wild mat is growing. |
| 0:08 | The founder decomposes. Wild moss continues to enrich its soil. |
| 0:12 | Moss has spread over 50 m from the seeder, past the 10 m bed. |
| 0:14 | The first trees establish as the surface warms and pressure rises. |
| 0:27 | The camera drops below the canopy. The run ends with 757 wild plants, including 191 trees. |

### Stress and fruit

Plants stop growing and ripening under stress. Inspect the plant to see the limiting condition. Restore water, power or nutrients while there is still health left. Severe stress kills a plant faster, and hardier plants lose health more slowly. At zero health a plant loses its fruit and withers over 18 simulation seconds. Wild sources can return when conditions improve. A permanent flower bed gets a native seed, while a lost player strain needs another packet.

**Pick fruit** adds two food from a mature tree or one from a vine. A healthy tree can ripen another crop in 60 seconds and a vine in 45. A visiting gardener can harvest fruit in a living dome when automatic harvesting is enabled. The pantry keeps a record of food already credited and accepts overflow when space opens. **Harvest seeds** or **Harvest spores** gives two packets, clears fruit and takes the plant back to 55% growth.

The film uses a staged glasshouse and a separate flat test site. The camera, clock and captions are scripted. The recording advances the game simulation, grants the later research and Bio level for the tree demonstration, runs the actual splice and spray actions, picks fruit and jumps ahead to an empty reserve. The counter shows simulated time. The terrain keeps its enriched patch after the last plants die.

The [branch generator](../../src/models/biology/TreeLimb.ts) bends each seeded axis, flares the bark into a curved collar and blends normals at the fork. Climbing vines follow the resulting branches. Meshes are generated on the client. Saves keep the plant description, growth and condition.

## Breed a flower

[Watch Amber lace grow from a cross to a seed-bearing flower](seed-workbench.mp4)

This 27-second demo uses the game’s biology panel in the same test settlement, with scripted input and accelerated growth. The two parent flowers are Coral spire and Moss lace. The lab produces a generation-two Amber lace at 1.31× size with 12 petals and 65% curl. The planted flower yields two packets with those traits.

1. Bring a living dome to 72% growth and study **Forest succession**. Three wildflower beds appear at 25% forest coverage. Keep the dome fed. Healthy plants take about 75 simulation seconds to mature before bonuses from gardeners and lantern moths.
2. Open the dome with **F** or select it in **N**. Under **Flower beds**, harvest a mature bloom for two individual seed packets. Leave two inventory slots free. The flower returns to 55% growth. Colonists tend food crops and leave these flowers for you.
3. Finish **Lantern moths** at 96 research points. Open a staffed, fully powered Biological Research Center at the exterior terminal beside its door. In **Seed workbench**, choose two packets. Try seeds from different beds. Drag the preview to rotate it and scrub from sprout to seed head.
4. Splice with inherited traits or use the controls earned through Bio XP. You can also spend one soil per study to unlock the first three controls early. Size ranges from 0.65× to 1.45×, petal count from 4 to 14, and curl from 0% to 100%. Leave **Species name** blank for a generated name or enter your own. **Splice seeds** exchanges the two selected packets for one new seed.
5. Return to **Flower beds**, choose your packet and use **Replace** on a bed. This spends one packet and eight nutrients. Harvest the old plant first if you want to keep its seeds. When the offspring matures, you can harvest it and use either seed as a parent again.

[Desktop console](desktop-workbench.jpg) · [Phone console](phone-workbench.jpg) · [Exterior terminal](seed-workbench.jpg) · [See the same offspring in the left flower bed](amber-lace.jpg)

The [specimen generator](../../src/models/biology/Specimen.ts) draws the same plant for both views from a saved set of traits. Each packet carries its generation, drawing seed, color, form and dial values. The save contains a fixed number of traits regardless of ancestry. Older flower packets and beds remain usable. Background canopy, food crops, moths and dome spores keep their own growth systems.

## Botanical encyclopedia

[Watch Vesper Heart unlock glow colour](encyclopedia.mp4) · [See the gradient editor](gradient-editor.jpg) · [Compare species at night](botanical-night.jpg)

![Vesper Heart and its two parents in the Botanical encyclopedia](botanical-atlas.jpg)

The walkthrough uses scripted input in the game's workbench and encyclopedia. A test colony starts with 14 discoveries, four packets and 455 Bio XP. Creating Vesper Heart brings it to 480 XP and unlocks level 9.

Open **Botanical encyclopedia** at a Biological Research Center. Filter by flowers, trees, vines or fungi. Search for a name or an inherited type, then drag a specimen to rotate it. Switch to **Night** to compare glowing markings. Select a parent or descendant to follow the family across pages.

At a staffed, powered lab, enter a new name for a lab creation and choose **Save name**. **Use default** restores its procedural name. Renaming updates packets, planted copies and family links. Wild plants and natural offspring keep their own names. Discoveries stay in the book even after the last plant is gone. Older saves recover existing seeds and plants, but some older varieties have no recorded parents or origin.

### Bio levels

The colony earns **25 Bio XP** the first time a splice produces a new species. Repeating an identical cross gives another seed with the existing name. Each powered lab with a researcher contributes **1 XP per 30 simulation seconds** to the shared total, even after the final research project. Open **Level rewards** to see the next unlock. Earlier soil studies count toward these levels.

| Level | Total XP | Control |
| --- | ---: | --- |
| 1 | 0 | Outdoor pioneers after Surface mycelium and full splicing after Lantern moths |
| 2 | 25 | Size |
| 3 | 55 | Foliage, lobes and petals, outdoor flowers and fungi |
| 4 | 90 | Curl |
| 5 | 140 | Flower and mushroom cap gradients and patterns, outdoor vines |
| 6 | 200 | Leaf gradients and patterns |
| 7 | 275 | Stem and root gradients and patterns, outdoor trees |
| 8 | 365 | Bioluminescence and emission patterns |
| 9 | 480 | Glow colour |

In **Colour & light**, select **Bloom**, **Leaf** or **Stem**. Click the three swatches to pick colours and slide the middle stop to shift the transition. Try a smooth wash, veins, stripes or dots. **Inherit** reverts that part to the parents' contribution. When both parents carry a gradient for the same part, A supplies the start and B the end. The offspring takes the middle colour and pattern from either parent and averages their midpoint positions.

Under **Glow**, choose the whole plant or a region and try a wash, dots, lines or spores. The glowing spore marks sit on the plant surface. They do not release particles or illuminate nearby objects. The glow pattern, target and colour pass together from a parent. The same traits appear on the seed preview, the grown plant and its encyclopedia entry.

## Plant a grove

[Watch a tree cross spread to generation five](hybrids.mp4) · [Tree × vine](tree-vine.jpg) · [Tree × mushroom](tree-cap.jpg)

The 30-second clip uses scripted inputs, accelerated simulation time and the game’s own biology panels in a test settlement. The lab crosses Iris crown with Mauve coil and Glacier cap. Mauve crown coil grows in the living dome, and Iris crown cap grows in a Glasshouse Forest. Both lines reach generation five. The final two shots predate planter size limits. Trees already growing in those small sockets stay there. New tree seeds need a larger planter.

1. **Find wild seeds.** Feed the Glasshouse Forest with soil, or grow a living dome to 72% and complete Forest succession. At 25% forest cover the **Grove floor** map reveals wild trees, vines and mushrooms. Look for flowers in the three beds or on the glasshouse floor. Select a mature plant and harvest two packets. Wild sources regrow and stay available.
2. **Choose the shape.** At the seed workbench, Parent A sets the main shape. Parent B adds inherited features. A tree can trail vines or carry mushroom caps on its branches. Reverse the parents to get a climbing or cap-shaped plant with woody features. Later crosses can combine all four groups. The middle control adjusts foliage, leaf count, lobes or petals according to the main shape.
3. **Choose open soil.** Open a building with **F** or select it in **N**. Choose a packet on **Grove floor** and tap the map or use **My position** while standing on the soil. Arrow keys move the cursor 25 cm, or 5 cm with Shift. Trunks, existing plants, beds, entrances, shared arches and gardener routes need clearance. Each planting spends one seed and eight nutrients.
4. **Follow descendants.** Full growth at normal speed takes 48 seconds for mushrooms, 75 for flowers, 76 for vines and 135 for trees. A visiting gardener and lantern moths can speed growth. Once mature, each hand-planted specimen and each of its offspring can raise two descendants. Every 55 eligible seconds the plant tries nearby ground. Each successful seedling costs two nutrients. The grove needs at least 75% health and 14 nutrients before each attempt.
5. **Shape the forest.** Dotted lines connect parents to offspring. Each generation varies in colour, size, curl and structure. Select a descendant to save its seeds. Uncheck **Allow natural spread** to pause dispersal. Thinning removes a specimen without yielding seeds. Automatic spread stops at 18 plants per floor, leaving six of the 24 spaces for hand planting. Spread stays within the current building. Carry seeds to start a branch in another dome.

[Living grove and ancestry map](grove-floor.jpg) · [Cap-bearing tree in the glasshouse](glasshouse-tree.jpg) · [Tree in a habitat tray](habitat-planter.jpg)

### Grow a climber

[Watch the 24-second timelapse](vines.mp4) · [Look up from the forest floor](vine-crown.jpg) · [See a tree and post in the glasshouse](glasshouse-vines.jpg)

Choose a vine as **Parent A**. A flower as **Parent B** adds blossoms along the stem. Turn up **Curl** for tighter coils. In **Grove floor**, choose open soil within about 2 m of a tree or a narrow, grounded post. For a ceiling canopy, plant near a clear stretch of mature mycelium wall away from airlocks and shared arches. The glasshouse supports tree and post climbing. Its glass stays bare. A vine without a support keeps its freestanding form, as do plants in household planters.

The film shows three accelerated views of 76 simulation seconds each. The first uses a controlled comparison with the same seed, a planted tree and a test post. At 0:08 the camera follows a vine onto a branch inside a mature living dome. At 0:16 it follows the wall to the crown. In the dome test, 12 vines found the membrane and 10 found trees. Both scenes use the game's grove clock, seeded plants and renderer with a scripted camera. The plants start in a supplied grove with natural dispersal paused.

The [climbing code](../../src/models/biology/ClimbingVines.ts) follows the trunks and forks used to draw the forest, including planted trees that bend around neighbours. It treats small fixtures as cylinders using their registered footprint and height, with a 3.15 m estimate when height is unavailable. Individual protrusions and leaves can intersect. Growth along the route comes from the saved plant's maturity. Removing a support makes the vine find a new one or return to its freestanding form at that same maturity. The game rebuilds the route locally when you return to the grove.

### Read a seed name

The default name describes the plant. In **Spiral Ember coil bloom · YQCA**, *Spiral* reflects high curl, *Ember* is the pigment group and *coil bloom* means a vine with flower ancestry. The short code helps distinguish similar seeds. New seeds can also carry *Dwarf* or *Giant* for size, *Plumed* for a high leaf or petal count, or *Lance* for low curl. Size takes precedence. You can still search for the original name in the [encyclopedia](#botanical-encyclopedia) after renaming a species.

### Give branches room

[Compare 135 seconds of growth in 11 seconds](growing-space.mp4) · [Preview the canopy on the map](canopy-preview.jpg)

![The same hybrid in open soil, next to a post and beside another tree](growing-space.jpg)

This controlled scene uses the grove growth clock and renderer. The same tree × vine seed grows in each bay. The middle one bends away from a fixed post. The last one shares light with a tree × mushroom rooted 1.19 m away.

Every size can grow on open soil in living domes and glasshouses. Select a seed and mark a spot to preview its likely canopy. A crowded spot can still work. Stems lean into clear space and branches on a crowded side stay shorter. A taller crown can reach over a low obstacle. New seedlings favour clear patches. Thinning a neighbour opens up room again.

The [growth model](../../src/models/biology/PlantSpace.ts) estimates clearance from the mature size of each planted specimen, canopy trunks, beds, paths, nearby equipment and the shell. It trains the mesh before generating normals. The spatial checks use simplified boundaries, so individual leaves can still touch background foliage. [Geometry tests](../../src/tests/features/PlantSpace.spec.ts) measure the space between adjacent trees through six stages at both levels of detail.

### Bring a variety home

| Socket | Locations | Accepted seeds |
| --- | --- | --- |
| Small | Habitat hydro trays, hydroponic cups | Small |
| Medium | Residential grow beds | Small and medium |
| Large | Tower lobby planters and custom floor pots | All sizes |

The seed workbench shows the smallest socket each cross can use. Parent A sets the growth habit. Try the **Size** dial at 0.8× to fit a tree into a medium grow bed or a vine into a small tray. Sockets check the mature plant even when it is still a seed. Existing plants in older saves keep growing and can be harvested.

[Glacier cap in a small tray](small-socket.jpg) · [Iris crown cap in a large lobby planter](large-socket.jpg)


Select **Indoor planters** in a habitat dome, residential tower or hydroponics station. Choose the fixture and a packet, then **Replace plant**. This spends one packet and replaces the original foliage or the previous plant. Harvest before replacing, moving or removing a fixture to keep its variety. Each indoor plant grows with power, yields two seeds per harvest and stays in its container. Custom rooms support pots and grow beds. Permanent tower beds stay available while fixtures that fold away at transit doors stay clear.

Detailed models appear near the player. The game draws up to eight nearby household plants per building, returning distant fixtures to their standard foliage. The saved plants continue growing. The [seed and save checks](../../src/tests/features/FlowerActions.spec.ts), [planter checks](../../src/tests/features/HomePlanters.spec.ts) and [network checks](../../src/tests/features/RootNetwork.spec.ts) cover the main interactions.

## Forest rendering and performance

### Sun through the canopy

[Drag the before and after divider](sunlight.html) · [Inspect the pool](pool.jpg) · [View the glasshouse exterior](glazing.jpg) · [Watch the 23-second walkthrough](sunlight.mp4)

![Light from the glasshouse lamps spills onto the boardwalk and wet soil](sunlight.jpg)

The comparison uses the same game camera, planted vines, seed and High preset on both sides. The walkway camera sits 1.9 m above ground, 4.65 m from the center of the glasshouse. The walkthrough follows a scripted camera through a mature glasshouse and a living dome. Both captures use the game's building spawner, forest geometry and surface renderer with a staged landscape.

The [grove light map](../../src/models/biology/GroveLight.ts) bakes root contact, overlapping tree crowns and light from individual mushrooms and path lamps into a 256 × 256 texture per grove. Its fourth channel carries a repeating pattern of light focused through a rippled surface. The shader projects that pattern along the sun onto the floor and vegetation. This approximation keeps a fixed lighting cost as more lamps appear. A new plant receives the baked light and casts a live shadow at close range. The original canopy determines the bake.

**High** adds contact-hardening sun shadows to the surface scene, screen-space ambient occlusion, thin-leaf subsurface scattering and Fresnel highlights. A living shell's shadow fades as it grows and darkens as its health declines. Luminous gills and night markings use the scene's bloom pass, with a half-float buffer on supported hardware. The scene keeps its existing ACES filmic tone mapping.

On High with WebGL 2, [glass and living tissue](../../src/models/biology/GlassOptics.ts) share a depth-aware view of the multisampled camera buffer. Refraction can only show objects already visible to that camera. The [planar reflection](../../src/models/biology/IrrigationMirror.ts) covers wet patches in the nearest visible grove within 13 m. A single 320 × 192 mirror captures up to eight batches every fourth frame. It approximates the ground as level near dome joins.

**Balanced** keeps filtered sun shadows and surface relief. **Low** skips the sun shadow pass. Both keep baked shading and damp soil, with screen refraction and the mirror disabled.

The following results compare commit `120d59e` with this lighting pass in headless Chromium on an RTX 4090 at 1600 × 900, High. Each view used two runs of 144 frames after warm-up, with a synchronized pixel read per frame. The timings cover the isolated forest scene. A full settlement has additional costs.

| View | Before median | After median | Before 90th percentile | After 90th percentile |
| --- | ---: | ---: | ---: | ---: |
| Walkway | 1.6 ms | 2.1 ms | 2.3 ms | 2.9 ms |
| Pool | 1.4 ms | 1.9 ms | 1.9 ms | 2.8 ms |

### Ground and vegetation

[Inspect a mushroom cap](cap-detail.jpg) · [Inspect a tree’s roots](root-detail.jpg)

Mushroom pores and root fibres use a single procedural texture inspired by [MapSynth](https://github.com/xirtus/Mapsynth). The game derives colour variation, slopes and roughness from the same noisy surface. [PlantRelief.ts](../../src/models/biology/PlantRelief.ts) bakes the pattern on demand, and each scene shares a 512 × 512 texture across the affected materials. Low quality skips this detail. The close-ups use the game models in controlled lighting.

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
