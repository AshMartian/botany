# Atmospheric oxygen and methane plants

Two powered process plants use the existing construction, buffers, gas pipes, conveyors, Terr-D hauling and machine controls. They are infrastructure rather than new Terr worker classes. Neither is an instant crafting recipe.

| Plant | Nominal power | One cycle at full supply | Net inventory inputs | Stored outputs |
| --- | --- | --- | --- | --- |
| MOXIE Oxygen Plant | 8 kW | 60 powered seconds | No water; atmospheric CO₂ intake | 1 Oxygen |
| Sabatier Methane Plant | 18 kW | 60 powered seconds | 2 Water (2 L), atmospheric CO₂ intake | 1 Methane + 2 Oxygen |

Power, throughput and gas canister units are game-scaled. Gas counts are normalized equal-molar process batches, not litres of uncompressed gas or kilograms. Water retains its existing one-litre inventory unit. These processes do not claim laboratory yields, hardware efficiency or a full physical atmospheric simulation.

## Chemistry and internal recycling

MOXIE implements `2 CO₂ → 2 CO + O₂`. It uses no water. The oxygen is stored and the carbon-monoxide exhaust is vented and recorded. See NASA's [MOXIE process description](https://www.nasa.gov/solar-system/moxie-could-help-future-rockets-launch-off-mars/).

The **Sabatier Methane Plant** combines a water electrolyzer with a Sabatier reactor:

- Electrolysis: `4 H₂O → 4 H₂ + 2 O₂`.
- Methanation: `CO₂ + 4 H₂ → CH₄ + 2 H₂O`.
- Internal water return gives the overall process: `CO₂ + 2 H₂O → CH₄ + 2 O₂`.

The returned two water batches stay inside the process. They are recorded as internal recycling, never credited as free inventory water. Only the net two litres are debited from external stock. NASA describes the [combined water/CO₂ methane-and-oxygen production approach](https://www.nasa.gov/directorates/stmd/space-tech-research-grants/producing-methane-and-oxygen-on-mars-using-proton-conducting-ceramics/).

## Build and operate

Both plants are paid Tier 2 constructions using ordinary refined components:

- MOXIE: 6 Iron, 3 Silicon, 4 Wire and 1 Power Core.
- Sabatier: 8 Iron, 4 Silicon, 4 Wire and 2 Power Cores.

Provide enough generation for all enabled machines. Two solar arrays supply 24 kW, so enabling both plants (26 kW before other loads) requires more generation or alternating their operation. Lower supply and machine condition slow productive work. Pausing preserves stock and elapsed work.

MOXIE needs no inventory feedstock. For Sabatier, deliver Water canisters into the 32-item plant buffer using **Move items**, a conveyor or Terr-D. A powered Terr-B melting recovered Water Ice can supply this chain automatically. Drinking-water utility tanks use a separate receipt ledger; this change does not silently drain them or promise a direct utility-pipe bridge.

Collect the gases into inventory, haul them to storage, or use dedicated gas pipes. Existing gas storage and factory/flight-deck consumption can receive them. Methane and oxygen are both products: the system never discards oxygen to make room for methane.

The plant panel shows committed status, cycle progress, inputs, outputs, stock, internal recycling and the process ledger. **Nominal process energy** measures productive work at the base rating; it excludes standby demand and existing grid-distribution adjustments. The normal power grid remains the authority for allocation.

## Custody, saves and terrain

Ingredients and every output settle together only at cycle completion. Space is checked after subtracting consumed input. Full output storage or missing water leaves progress intact and spends no input. A blocked plant does not bank extra work.

Optional `ProductionUnit.atmosphere` ledger version 1 persists cycles, atmospheric CO₂ intake, vented CO, net water consumption, internal recycled water and nominal work. Old saves are not rewritten with synthetic ledgers. Invalid ledger quantities are rejected for recovery. Reloading creates no offline output, refill or extra water.

The atmosphere is an implicit rate-limited intake, not a newly mined deposit. Existing ore, buried ice, caves, quarry budgets and coordinate histories remain untouched. New optional objectives complete on actual plant cycles, not merely placed models; the 15 main progression objectives remain unchanged.

The procedural models have distinct intake/reactor/tank layouts, SVG catalog icons, grounded 2.4 m footprints and measured rotated collision envelopes. Existing gas inventory uses its volatile-storage presentation.

## Validation

Final results are recorded with the release handoff. Dedicated tests cover powered cycles, shortages, both-product capacity, power fractions, pause/reload, malformed saves, unchanged resource histories, real gas-pipe export, physical water hauling, shared walk-up readings, optional quests, UI transfers, model geometry and collisions. UI checks are Chromium desktop/touch emulation, not physical-device or calibrated performance certification.

## Factory co-products and recovery

New **Iron Oxide Electrolysis** and **Silica Oxide Electrolysis** profiles run only in a powered industrial factory bay. Each uses 2 ore for 1 refined Iron/Silicon, 1 Oxygen and 1 Slag per 20-second cycle, at 24 kW nominal process demand. These are explicit game-scaled separation profiles, not an assertion that every ordinary smelting route liberates oxygen. Existing wet and ordinary ore recipes are unchanged. NASA describes [molten-regolith electrolysis producing oxygen and iron/silicon alloys](https://ntrs.nasa.gov/citations/20240013999).

All recipe outputs settle atomically. A product can follow its own internal conveyor, or remain in the shared factory buffer. Gas pipes can export shared-buffer oxygen into storage or other existing gas endpoints. An Iron conveyor cannot hide unrouted Oxygen/Slag collection controls. Capacity includes every product; no gas is silently discarded when its outlet is full. New outputs survive inlets, belt custody, collection and reload using the existing inventory ledger.

Slag is a visible mineral inventory item and can be reused with **Mix Slag Concrete**: 3 Slag + 1 Water → 4 Concrete. This is aggregate recycling, not a source of new metal or water. Construction forecasts credit all queued co-products, track dedicated outputs by item, and show their actual producer without counting the same intermediate twice.

| Method | Products to handle | Status |
| --- | --- | --- |
| Oxide electrolysis | Refined material, oxygen, refractory slag | Implemented explicit factory profiles |
| Water electrolysis + Sabatier | Methane, oxygen, internal returned water | Implemented integrated plant |
| CO₂ electrolysis (MOXIE) | Oxygen, carbon-monoxide exhaust | Implemented; CO is recorded as vented |
| Hydrogen reduction of an oxide | Metal, water/steam, gangue | Future distinct process; not free oxygen from an existing recipe |
| Carbon-based reduction | Metal, CO/CO₂ exhaust, slag | Future distinct process; not assigned to all smelting |

## Local and global atmospheric accounting

`ProductionState.emissions` records completed-cycle atmospheric CO₂ intake and vented CO independently, with per-installation counters and explicit saved geographic anchors where available. Global totals persist when a plant is dismantled. Reloading, partial work, blocked output, paused operation and stored gases produce no duplicate emissions. Legacy unit histories are retained but are not guessed/backfilled into a new global ledger.

CO is not a significant direct greenhouse gas like CO₂. It affects atmospheric chemistry indirectly on Earth; that is not a validated Mars CO₂-equivalent factor. [NOAA's explanation](https://gml.noaa.gov/education/isotopes/otherisotopes.html) supports keeping species separate. MOXIE conversion does not destroy planetary carbon: CO₂-derived carbon remains in its CO exhaust. Stored methane/oxygen are not atmospheric releases.

The UI therefore says **Temperature effect: not modelled**. These normalized process counters are not tonnes, ppm, a local plume concentration or a computed global temperature. No per-cycle Kelvin increase, Earth GWP coefficient, weather fog change or claimed cooling benefit is attached.

A future climate coupling must first map process units to calibrated species mass and stored chemical energy. Local waste heat needs an air/ground energy budget and transport; global warming needs background atmospheric mass, pressure, radiative effects and Mars photochemistry. Electrical input is not automatically all waste heat because products can store chemical energy. Neither local process heat nor optical dust/fog should be mistaken for a planetary greenhouse-temperature simulation.
