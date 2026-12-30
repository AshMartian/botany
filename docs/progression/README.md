# From loose regolith to Open sky

**The first pressure point is water.** Two identical starter settlements admitted four people in 152 seconds. On a 12 L deposit, drinking water ran out at 7:27 and all four had evacuated by minute ten. On 43 L, all four stayed with nearly 24 L stored. Survey the next lens before inviting residents.

**Breathable air depends on all three industrial lines.** In the [three-hour comparison](#three-hour-comparison), 12 settlers earned Open sky at 1:37:50. A missed wafer order cooled the planet below 5 °C. Repeating orders restored safe conditions without another award.

Run the [economy audit](../../src/tests/features/ColonyEconomy.spec.ts) from the repository root. The long run prints bills, award times and a three-hour survival comparison.

```sh
COLONY_ECONOMY_REPORT=long node_modules/.bin/vitest run src/tests/features/ColonyEconomy.spec.ts
```

Use `1` to stop at the oxygen award. Without the variable the tests run the first 17 minutes and a separate five-minute trial starting all three climate machines from empty buffers.

The audit spends [catalog](../../src/models/building/FabricationCatalog.ts) batches in order against real inventory IDs, then checks whether machines can be built before their outputs are available. It covers 29 designs, 28 recipes, eight furnishings, four room kits, three tower presets and three factory bays. The production and settlement cases run separate simulation clocks from preplaced sites. They skip travel, placement checks, terrain work and player input.

## The first hour

| Goal                     | What to do                                                                                                                                                   | Cost or feedback                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First machine            | Collect 3 regolith for Terr-B. Use hand crafting for early parts.                                                                                            | The auxiliary RTG works before grid power. A queued iron batch takes 3 regolith and 20 powered seconds.                                                         |
| First steady supply      | Add a Solar Array and a Terr-C on fresh ground.                                                                                                              | 47 regolith and 21 batches for all three buildings. Terr-C delivers 12/min and fills its 32-item buffer in 160 s.                                               |
| First delivery           | Route Terr-D from Terr-C to a Storage Zone. Place a powered Terr-H depot within 80 m of the rover's home.                                                    | Four delivered items clear the logistics lesson. Enabled storage within 300 m can fund construction. Collect machine outputs or transport them into storage.    |
| First residents          | Add an extractor, tank, hydroponic garden, habitat, recreation dome, landing pad and three more arrays. Keep water connections within 18 m or use junctions. | The complete starter site costs 301 regolith in 123 batches and draws 47 of 48 kW. Resident arrivals occurred at 60, 90, 120 and 152 s after utilities started. |
| First repair             | Supply a Maintenance Kit to Terr-H. Keep an open approach for charging.                                                                                      | Below 75% condition a 20 s repair restores 25 points. Feed 2 iron and 1 wire per kit.                                                                           |
| First biological samples | Staff the lab. Plant the culture from research point 18 and reach 35% soil quality to resume work toward the spore at 42.                                    | A reclaimer turns 1 regolith and 1 habitat waste into soil in 8 s. [Grow a forest](../biology/README.md) to add food and oxygen.                                |

A fresh 360-unit quarry lasts 30 minutes at full output. The 254 units after the initial hand-gathered 47 take at least 21:10 to dig. A single processor would spend 41 minutes on all 123 batches at 20 s each. These are throughput estimates. Hand crafting, parallel machines, ore, bottled water, wear and blocked routes change the result.

See [Supply a design](../construction/README.md#supply-a-design) for the controls. The [recipe book](iron.jpg), [factory dependency](membrane.jpg) and [local readings](atmosphere.jpg) are Chromium captures from a staged colony. Phone captures use touch emulation.

## Building inventory

Values are regolith required from empty stock for each base design. Water uses the four-regolith recipe. Each quote rounds up to whole batches. Combined projects reuse leftovers, so add bills before planning. Extra foundations, roads, upgrades, bays and connections are separate.

| Function                 | Standalone regolith or required research sample                                                                                    |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| Production               | Replicator 3 · Terr-C Excavator 17 · Terr-E Polar Harvester 21 · Industrial Factory 129                                            |
| Logistics                | Storage Zone 8 · Terr-D Rover 36 · Terr-H Service Depot 21 · Landing Pad 28                                                        |
| Power                    | Solar Array 27 · Wind Turbine 40 · Power Pylon 12                                                                                  |
| Water and food           | Water Extractor 11 · Water Tank 12 · Pipe Junction 3 · Hydroponic Garden 16                                                        |
| Construction and housing | Terrain Leveler Pad 10 · Habitat Dome 32 · Recreation Dome 15 · Residential Tower 98                                               |
| Biology                  | Research Center 58 · Soil Reclaimer 22 · Moss Seeder 6 · Glasshouse Forest 89 · Mycelium Bed 1 culture · Living Spore Dome 1 spore |
| Climate                  | Atmospheric Exchange 102 · Orbital Air Terminal 105 · Carbon Vault 72 · Solar Mirror Array 103                                        |

Tower footprints raise the Court and Wing presets to 155 and Spire to 164. Fixed fittings are included. A custom sofa needs one Alloy Frame and two Fiber Rolls. That costs 17 regolith and leaves a spare frame. A full lounge costs 21, a bunk room 23, a workshop 22 and a grow room 16. Moving the same furniture between floors incurs no new bill.

## The first industrial order

The Exchange needs **4 Exchange Membranes, 3 Alloy Frames, 4 Wire and 2 Power Cores**. Frames come in pairs for 3 iron and 1 regolith. Two steps require real machine time.

1. Feed the Replicator 3 regolith and 1 Water for two Fiber Rolls per batch.
2. Fit an Assembly cell in the Industrial Factory. Each pair of rolls and 1 Silicon Wafer yields one membrane. Wire a generator to the factory.

The audited line uses Terr-C, Terr-B, a factory, a wind turbine and a solar array. Two standard belts carry regolith 8 m and rolls 14 m. A 16 m wire powers the factory. The cell and links together add 6 iron, 7 wire and 1 wafer. The full line costs **246 regolith**, or **342** including the first Exchange when batching together. Peak usage is 21 of 30 kW. A lone turbine supplies 18 kW.

Starting with four Water in Terr-B and four wafers in the factory, actual membranes arrived at **65, 85, 105 and 125 s**, including a save and restore at 62 s. Each standard belt moves up to 15 items/min. Continuous membrane production uses 9 regolith, 3 Water and 3 wafers/min. The digger supplies the first stream. Refill the other two and clear outputs. Producing all three inputs from regolith would take 30 units/min against a single digger's 12.

## Replicating a district

Each test district had a pump, tank, garden, moss, habitat, recreation dome, landing pad, Exchange, wind turbine and two solar arrays. Each drew 41 of 42 kW and cost 310 regolith. Three cost 900 when pooled, excluding the production line. The three lenses held 43, 48 and 48 L.

An Exchange doubles working greenery's oxygen conversion within 120 m. Keep local generation sufficient, the grid healthy, housing enabled, at least 1 L in nearby tanks and some active greenery for 60 s. Mature moss, a half-grown glasshouse forest or a healthy mature living dome also recovers 90% of residents' drinking water. Farming still consumes water. Space Exchanges at least 600 m apart. Each additional sustained district adds 25% to the boosted rate, up to five districts.

At minute 17, each district receives three empty Glasshouse Forests, three Soil Reclaimers and four solar arrays. Each reclaimer starts with 10 regolith and feeds one forest over a 16 m belt. Residents supply the waste. The expansion costs 1,485 regolith including belts and feedstock. The grid now draws 240 of 270 kW.

| Elapsed time | Observed result                                                                                                                                                               |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1:19         | Second settlement award, 10 XP                                                                                                                                                |
| 16:32        | Three sustained districts and 1% global oxygen unlock condensate recovery and award 30 XP.                                                                                    |
| 17:00        | All 12 residents use 90% drinking water recovery. Each tank holds over 23 L. Global O₂ 1.023%, CO₂ 94.427%, temperature −61.8 °C.                                             |
| 18:24        | All three districts have at least one forest at 95% canopy. Condensate now replaces the last 10% of drinking water.                                                           |
| 29:56        | The last ice deposit runs dry. Food production from forests eventually fills the pantry, pausing irrigation.                                                                  |
| 1:09:48      | Three **inhabited** districts earn Oxygen reserve at 20% native oxygen for 60 XP. O₂ 20.006%, CO₂ 75.447%, temperature −62.5 °C. All 12 residents remain, with 60.50 L stored and 263.96 food. |

The oxygen network permanently unlocks condensate recovery. It requires a sustained district with at least 95% canopy in a powered Glasshouse Forest or a healthy mature Living Spore Dome. It covers drinking water only.

The [Atmosphere panel](../../src/views/gui/AtmospherePanel.vue) compares local and planetary gases and temperature, reports exchange rates and tracks the next one-time award. The [climate model](../../src/models/scene/Climate.ts) starts at 0.13% O₂, 95.32% CO₂ and −63 °C. Industrial use, methalox launches and spent cryogenic coolant release CO₂. Machines add heat and local plumes dissipate. Oxygen conversion slows at 21% to replace losses from respiration and dilution. [Dust and fog](../../src/models/scene/Atmosphere.ts) respond to temperature and oxygen. These are accelerated game values.

## After the oxygen award

Both strategies start from the same saved stock and roster at the 20% award. The lenses are dry and the tanks hold 60.50 L.

| Strategy                                                    | Outcome                                                                                                                                                                                                                     |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rely on the initial 90 regolith in the reclaimers           | Hydroponics starts drawing from tanks 41 min 23 s after the award as forest food production falls. Drinking water runs out after 89 min 29 s. The first resident evacuates after 90 min 28 s.                               |
| Connect one fresh Terr-C to one Soil Reclaimer per district | Three 12 m belts and three excavators cost 75 regolith together. Demand rises to 261 of 270 kW. At three hours from startup, 110 min 12 s after the award, all 12 residents remain. Food holds at 263.96, water at 60.50 L. |

At the three-hour mark the automated site measured 21.000% O₂, 74.466% CO₂ and −62.33 °C. Each new digger used 104 of 360 available regolith, including material held in buffers. When soil production stalls, hydroponics draws down even a well-stocked reserve. Below 1 L locally, a district loses drinking water recovery as well. Automated soil supply conserved water for the entire comparison. It still depends on finite regolith and power. The audit assumes clear dig sites and skips terrain obstruction checks.

## Opening the sky

At the **Oxygen reserve** award, the 20% oxygen reading represents just **0.122 kPa of O₂** in a 0.610 kPa atmosphere. The three districts still need more air, less CO₂ and heat. The [atmosphere panel](../../src/views/gui/AtmospherePanel.vue) shows oxygen percentage alongside O₂ and CO₂ partial pressures. Earlier oxygen milestones still depend on biological conversion.

Keep the forest supply running. Add the following [machines](../../src/models/machines/PlanetIndustry.ts) to each district. One set draws 24 kW before mining, processing and conveyors.

| Machine | Construction bill | Paid work at full power |
| --- | --- | --- |
| Orbital Air Terminal | 6 Alloy Frames, 3 Exchange Membranes, 2 Power Cores, 6 Wire | 10 kW and 1 Wire per 120 s. Imports 0.02 kPa/s of 21% oxygen mix until imports total 100 kPa. |
| Carbon Vault | 6 Concrete, 4 Alloy Frames, 2 Exchange Membranes, 1 Power Core | 6 kW and 1 Regolith per 60 s. Binds CO₂ in minerals, preserving feedstock for the oxygen reserve. Pauses near 0.04 kPa and restarts as emissions accumulate. |
| Solar Mirror Array | 5 Alloy Frames, 3 Photovoltaic Cells, 1 Exchange Membrane, 2 Power Cores | 8 kW and 1 Silicon Wafer per 120 s. Reflectors heat the planet toward 12 °C. They need continued steering at the target. |

### Building the supply lines

Use three Terr-C excavators on separate deposits, four Replicators and six extra solar arrays **per district**. Give each arrow a standard 16 m conveyor. Choose the item made by the upstream machine. All three lanes can start empty.

| Lane | Route | Audited orders per district |
| --- | --- | --- |
| Air | Terr-C → Refine Iron → Craft Wire → Orbital Air Terminal | 40 iron batches and 20 wire batches produce 60 Wire. The terminal stops importing automatically. |
| Carbon | Terr-C → Carbon Vault | Send regolith directly. |
| Heat | Terr-C → Refine Silicon → Craft Silicon Wafer → Solar Mirror Array | Start with 64 silicon batches. Ten wafer batches yield 20 wafers, enough for 40 minutes of steering. |

To maintain warmth, select **Repeat while supplied** and **Save repeating order** on both silicon processors. The test deliberately waits until the first ten wafer batches run out to demonstrate recovery. In play, set both to repeat earlier. Watch the mirror's input, the wafer maker's output and the excavator's remaining deposit.

Across all three districts the expansion adds 21 belts, including 42 Iron and 42 Wire for those links. The combined bill is **1,666 regolith in 768 batches** with whole-batch rounding. Demand rises from 261 to **468 of 486 kW**. The construction replay accounts for parts separately from the operating stock mined below.

### Three-hour comparison

This run branches from the same soil-supplied save at 1:09:48. The [game's Open sky check](../../src/models/scene/Climate.ts) requires 120 consecutive seconds with three sustained, inhabited districts. Each Exchange location and the global atmosphere must meet all five limits together. The required ranges are 80–110 kPa total pressure, 19.5–23.5% oxygen, 18–23 kPa O₂, at most 0.10 kPa CO₂ and 5–32 °C. These are gameplay thresholds.

| Elapsed time | Observed result |
| --- | --- |
| 1:14:48–1:15:48 | Switch off all nine climate machines. Paid work, imports and carbon storage stop for 60 s. Temperature falls from −30.90 to −31.92 °C. Restore power. |
| 1:35:51 | First safe second. Total pressure reaches 85.34 kPa, O₂ reaches 18.01 kPa, CO₂ measures 0.04009 kPa and temperature is 12 °C. |
| 1:37:49–1:37:50 | Save and reload at 119 seconds. The next tick awards **Open sky** once for 100 XP, bringing the total to 230. Crew can unseal at all three Exchanges. |
| 1:39:59 | Imports reach 100 kPa. Remaining native gas contributes another 0.196 kPa. |
| 1:54:47 | All three mirrors have spent their last wafer. Temperature drops to 4.96 °C. The safe streak resets and outdoor unsealing is blocked despite the award. |
| 1:57:18 | After reloading the cold save and enabling repeating orders, the planet has held safe conditions again for 120 s. Supply comes from the existing lines and XP stays at 230. Reload with both orders active. |
| 3:00:00 | Conditions stayed safe for the rest of the run. The planet measures **100.197 kPa, 21.088% O₂ (21.130 kPa), 0.04003 kPa CO₂ and 12 °C**. All 12 settlers remain in three districts with the same 60.50 L in reserve. |

**The next bottleneck is the silicon quarry.** Each district's three new excavators used 216, 86 and 360 regolith respectively out of 360 per cell. Each terminal spent 14 Wire, each vault spent 22 Regolith and each mirror spent 53 Silicon Wafers. Of the 120 wafers made per district, 67 remained buffered. That buys another 134 minutes of steering at full power, plus any time left on the current wafer. Move the excavator to fresh ground and reconnect its conveyor, or [plan the next quarry](#quarry-replacement) with a Terr-D before those buffers run dry.

The audit reconciles mined regolith, recipe inputs and outputs, stock in every new buffer, and partially used deliveries against the colony's receipts. It uses live production, grid, water and colony rules with staged building locations and quoted construction bills. The clock excludes construction and travel. The test round-trips colony saves through local storage and validates serialized production state. It skips browser controls, IndexedDB transaction timing, site placement and terrain obstruction checks.

## Quarry replacement

Open **Quarry replacement** on a Terr-C in the machine console or drone inspector. Existing collectors stay manual until you choose a plan. The same settings remain in effect when you close the console and when you reload.

1. Give a Terr-D a pickup at this rig and choose a destination. If the rig feeds a belt, an idle Terr-D can take over deliveries to its receiver. Select the trucks that should follow the next rig. An autopilot truck needs a current or saved route here. It still checks demand before moving a load.
2. Choose **Scout & ask**. At 20% remaining or three minutes of full production, whichever comes first, the colony starts an eight-second survey. On fresh regolith that's 72 of 360 units left. A 48-unit ore vein triggers at 36 left. The scout looks within 48 m for the same material, a reserve at least half full, room for excavation, and a route to the receiver. A field alert links back to your plan.
3. [Review the site](quarry-site.jpg), mark it on the map or request another. Once the source runs dry and the last available stock leaves the buffer, **Deploy Terr-C** buys the new rig for 3 Iron, 2 Wire and 2 Regolith. Manual approval can use your pack and opted-in storage. The colony puts the old rig on standby. The truck clears its current load and any bridge or roundabout before switching pickup. Existing belts and their reserved stock stay in place.
4. The **first delivery from the replacement** unlocks [automatic deployment](quarry-unlock.jpg) for the colony. Power a Service Depot within 80 m of the current rig. Set a limit of one to five purchases per plan and enable automatic spending. Each replacement uses only enabled Storage Zones within 300 m of its site. At the limit, scouting continues and spending requires approval again.
5. **Ask before spending** keeps the plan and revokes future purchases. **Stop plan** also stops scouting and cancels pending pickup changes. Any completed purchase and already active route remain. Reassigning the excavator to a different vein or a directed tunnel cancels the plan.

**Travel with a plan running.** Open Terr-A → Quarry network to see each active plan, remaining stock, spending permission, destination inventory and truck activity. Mark the rig for a return trip or select **Manage Terr-C** to review a location and change the spending limit. Missing power, funds or a clear approach hold the plan. Automatic orders retry after 20 active seconds. A final cut can invalidate a proposed site.

Quarries and trucks work anywhere on the surface map while the simulation runs. The sim reads height grids, edits, deposits and the saved excavation solids without loading the district into the scene. An open quarry changes the haul route. A covered tunnel leaves the ground above it drivable. A missing grid takes time to read, so the vehicle or tool waits. Ordinary grid power is still shared. Storage range, dock access and service coverage are local. Closing the game stops the clock.

### Running Terr-C yourself

| Goal | How to do it |
| --- | --- |
| Move the same rig | Finish the freight handoff, clear assignments, disconnect lines and enable power. Open **Drive Terr-C** in the console or drone inspector. Steer with WASD, arrows or the touch controls. Space brakes, V changes view, E deploys on clear ground and Esc cancels. The rig keeps its identity, wear and stock. [Driving view](terr-c-drive.jpg) |
| Dig by hand from the cab | Choose **Operate bucket & drill**. Use A/D for heading and W/S for reach. Tap **Scoop** or press Space. Each stroke needs five powered seconds. One item requires four cubic metres of regolith. Loose spoil stays with the workface. [Bucket view](terr-c-bucket.jpg) |
| Bore into a hillside | Select **Borer**, choose a heading and set the down angle with W/S or the slider. **Advance drill** feeds the next overlapping cut. The mouth starts 4 m from the rig. Up to 16 advances of 1.25 m extend the shaft. Changing pitch starts a branch at the same mouth. A saved ore assignment uses the guided drill instead. **Resume auto** returns control to the saved order. [Drill view](terr-c-drill.jpg) |
| Move a disconnected building | Empty storage and remove assignments. **Pack to move** leaves a kit at the site. Collect it within 8 m, then choose **Build / Place** in Inventory. The original bill, charge, wear and factory expansion travel with the kit. Pay only for new earthworks. Foundations, custom housing, rooted habitats and legacy factories stay on site. [Place a kit](packed-building.jpg) |
| Recover components | **Dismantle** shows the parts before confirmation. Collect the cache within 8 m. Each material returns half its original paid quantity, rounded down. A kit and a salvage cache are mutually exclusive. [Review the quote](salvage-quote.jpg) |

Direct driving and tool operation require the rig's local terrain. Use remote orders for work at distant sites. A work arm is a Terr-C attachment. The player stays at the surface while the cutter advances underground.

### Two-colony travel test

[Survey proposals](outpost-survey.jpg) · [After both deliveries](outpost-delivery.jpg) · [On arrival](outpost-visit.jpg) · [Raised inspection camera](outpost-quarry.jpg)

The [browser scenario](../../tests/e2e/remote-outposts.spec.ts) stages two working districts on sloping saved grids, 9.1 km and 10.6 km from the player. Both start with the automation unlock, a one-rig budget, two units left and exactly one construction bill in local storage. It accelerates production seconds, closes the console, then checks both deliveries. After each colony pays for construction, its store receives the final two units from the old quarry and four from the replacement. On arrival in the first district, the test checks the rig’s position and elevation, the newly rendered cuts and the other district’s continued extraction. It also verifies that the waypoint sits below the objective at tablet and phone widths and can be cleared by touch.

The [headless test](../../src/tests/features/RemoteQuarries.spec.ts) also restarts with an empty terrain cache. It advances both replacement deposits to their last two units and authorizes one more purchase only in the west. The east has supplies and still waits for review. A [separate ore run](../../src/tests/features/RemoteOreDelivery.spec.ts) reloads the truck in transit and accounts for all 48 units of one finite vein.

The [drive](../../tests/e2e/excavator-drive.spec.ts), [arm](../../tests/e2e/work-arm.spec.ts) and [recovery](../../tests/e2e/packed-buildings.spec.ts) checks use player controls. The recovery test builds a truck, carries it through a reload, redeploys it and collects 2 Iron and 1 Wire once.

### What the tests establish

- [Browser walkthrough](../../tests/e2e/quarry-replacement.spec.ts) starts with a staged five-machine district and two units left. It taps through the [phone layout](quarry-phone.jpg), pays for the first rig, checks the actual delivery, then closes the console. It advances the second reserve to its final unit and accelerates the live production clock. Both new rigs must appear in the scene. The same truck must serve the same storage after the second purchase. The test stops the plan in the [drone inspector](quarry-drone.jpg).
- [Full reserve run](../../src/tests/features/QuarryLoop.spec.ts) uses a flat surface and a successful cut callback, with real hauling, charging, belts, recipe processing, payment and IndexedDB saves. The first purchase uses up all starting Iron. A Terr-B refines delivered regolith and sends Iron back to storage. The next rig mines all 360 units. Scouting starts after 288 cuts. With one truck, the automatic purchase took 6,999 additional simulation seconds after authorization. By the next delivery the line had moved 367 units in total and refined 119 Iron. The 30-minute figure in a survey is the minimum extraction time. A full output buffer and travel can extend it substantially.
- [Ore run](../../src/tests/features/QuarryOre.spec.ts) uses Babylon's NullEngine and real volumetric cuts. A final cut invalidates the first proposed site. The test rejects it, finds another, simulates the saved building receipt, reloads and verifies fresh ore delivery. [Deployment tests](../../src/tests/features/QuarryDeployment.spec.ts) separately exercise duplicate payments, stale saves and recovery. [Freight tests](../../src/tests/features/QuarryFreight.spec.ts) cover loaded trucks, road crossings, battery outages, belts, autopilot and multiple receivers.

## Balance findings

- **Protect the first residents.** Show estimated drinking time remaining when a pump runs dry. A 12 L site still looked healthy for over five minutes after extraction stopped.
- **Check when players switch to automation.** Hand crafting still beats a timed order for common parts. After the starter objectives, the guide now points to the first membrane, then to the Exchange and planetary goals. Watch whether players prepare a line before their first shortage.
- **Flag the next supply failure.** Warn when a reclaimer is empty and a forest is consuming its last nutrients. In the long run, soil shortages became water shortages despite hundreds of food units remaining.
- **Reward local production.** Food and drinking reserves are shared. The four skill upgrades cost 40 XP combined. Three moss beds and the second settlement already earn that much. Consider a district upgrade for occupied sites maintaining local reserves and production for a full day.
- **Check thermal reserves.** A repeating wafer order can keep mirrors running for hours after a quarry runs dry. The quarry and machine buffers together determine how much time remains.

## Changing the economy

[FabricationCatalog](../../src/models/building/FabricationCatalog.ts) reads the live registries. It quotes current stock, resolves names to inventory IDs, and expands quantities into whole batches. The pure [bill function](../../src/models/building/BuildObject.ts) is shared by the catalog, crafting, machine inputs and furnishings. Previewing a bill never spends inventory.

| To change | Edit |
| --- | --- |
| Structure costs, tier and footprint | [BuildRegistry](../../src/models/building/BuildRegistry.ts) and the configured footprint in [buildingStore](../../src/stores/buildingStore.ts) |
| Yield, inputs and automation | [CraftingRecipe](../../src/models/building/CraftingRecipe.ts). Set `requiresBuildingId` for a placement prerequisite, `automationOnly` for a timed machine order and `factoryBay` for a fitted machine. The default bay is the assembly cell. |
| Factory installation bill | [bayCatalog](../../src/models/machines/FactoryBays.ts) |
| Raw harvesting instructions | [FabricationCatalog sources](../../src/models/building/FabricationCatalog.ts) |
| New stackable component | [IndustrialPart](../../src/models/inventory/items/components/IndustrialPart.ts), [inventory icons](../../src/models/inventory/ItemIconRegistry.ts) and an output recipe |
| Furniture parts, layouts and room kits | [InteriorLayout](../../src/models/building/InteriorLayout.ts) |
| Climate construction bills, inputs and power | [PlanetIndustry](../../src/models/machines/PlanetIndustry.ts) |
| Gas rates, heat, spacing and awards | [Climate](../../src/models/scene/Climate.ts) |

After a change, run the [catalog tests](../../src/tests/features/FabricationCatalog.spec.ts), the economy replay above and the [browser scenarios](../../tests/e2e/recipe-book.spec.ts). A change to early processing can affect every later bill.
