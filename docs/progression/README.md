# From loose regolith to 20% oxygen

**The first pressure point is water.** Two identical starter settlements admitted four people in 152 seconds. On a 12 L deposit, drinking water ran out at 7:27 and all four had evacuated by minute ten. On 43 L, all four stayed with nearly 24 L stored. Survey the next lens before inviting residents.

Run the [economy audit](../../src/tests/features/ColonyEconomy.spec.ts) from the repository root. The long run prints bills, award times and a three-hour survival comparison.

```sh
COLONY_ECONOMY_REPORT=long node_modules/.bin/vitest run src/tests/features/ColonyEconomy.spec.ts
```

Use `1` to stop at the oxygen award. The default tests omit the environment variable and run the first 17 minutes.

The audit spends [catalog](../../src/models/building/FabricationCatalog.ts) batches in order against real inventory IDs, then checks whether machines can be built before their outputs are available. It covers 26 designs, 28 recipes, eight furnishings, four room kits, three tower presets and three factory bays. The production and settlement cases run separate simulation clocks from preplaced sites. They skip travel, placement checks, terrain work and player input.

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
| Climate                  | Atmospheric Exchange 102                                                                                                           |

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
| 1:09:48      | Three **inhabited** districts reach 20% global oxygen for 60 XP. O₂ 20.006%, CO₂ 75.447%, temperature −62.5 °C. All 12 residents remain, with 60.50 L stored and 263.96 food. |

The oxygen network permanently unlocks condensate recovery. It requires a sustained district with at least 95% canopy in a powered Glasshouse Forest or a healthy mature Living Spore Dome. It covers drinking water only.

The [Atmosphere panel](../../src/views/gui/AtmospherePanel.vue) compares local and planetary gases and temperature, reports exchange rates and tracks the next one-time award. The [climate model](../../src/models/scene/Climate.ts) starts at 0.13% O₂, 95.32% CO₂ and −63 °C. Industrial use, methalox launches and spent cryogenic coolant release CO₂. Machines add heat and local plumes dissipate. Oxygen conversion slows at 21% to replace losses from respiration and dilution. [Dust and fog](../../src/models/scene/Atmosphere.ts) respond to temperature and oxygen. These are accelerated game values.

## After the oxygen award

Both strategies start from the same saved stock and roster at the 20% award. The lenses are dry and the tanks hold 60.50 L.

| Strategy                                                    | Outcome                                                                                                                                                                                                                     |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rely on the initial 90 regolith in the reclaimers           | Hydroponics starts drawing from tanks 41 min 23 s after the award as forest food production falls. Drinking water runs out after 89 min 29 s. The first resident evacuates after 90 min 28 s.                               |
| Connect one fresh Terr-C to one Soil Reclaimer per district | Three 12 m belts and three excavators cost 75 regolith together. Demand rises to 261 of 270 kW. At three hours from startup, 110 min 12 s after the award, all 12 residents remain. Food holds at 263.96, water at 60.50 L. |

At the three-hour mark the automated site measured 21.000% O₂, 74.466% CO₂ and −62.33 °C. Each new digger used 104 of 360 available regolith, including material held in buffers. When soil production stalls, hydroponics draws down even a well-stocked reserve. Below 1 L locally, a district loses drinking water recovery as well. Automated soil supply conserved water for the entire comparison. It still depends on finite regolith and power. The audit assumes clear dig sites and skips terrain obstruction checks.

## Balance findings

- **Protect the first residents.** Show estimated drinking time remaining when a pump runs dry. A 12 L site still looked healthy for over five minutes after extraction stopped.
- **Check when players switch to automation.** Hand crafting still beats a timed order for common parts. After the starter objectives, the guide now points to the first membrane, then to the Exchange and planetary goals. Watch whether players prepare a line before their first shortage.
- **Flag the next supply failure.** Warn when a reclaimer is empty and a forest is consuming its last nutrients. In the long run, soil shortages became water shortages despite hundreds of food units remaining.
- **Reward local production.** Food and drinking reserves are shared. The four skill upgrades cost 40 XP combined. Three moss beds and the second settlement already earn that much. Consider a district upgrade for occupied sites maintaining local reserves and production for a full day.
- **Separate oxygen from habitability.** The final award measures oxygen and occupied districts. High CO₂ and low temperature persist. A later goal could require stable temperatures and a lower CO₂ fraction for multiple days.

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
| Gas rates, heat, spacing and awards | [Climate](../../src/models/scene/Climate.ts) |

After a change, run the [catalog tests](../../src/tests/features/FabricationCatalog.spec.ts), the economy replay above and the [browser scenarios](../../tests/e2e/recipe-book.spec.ts). A change to early processing can affect every later bill.
