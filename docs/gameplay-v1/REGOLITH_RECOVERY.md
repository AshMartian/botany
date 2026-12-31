# Regolith recovery and craft balance

## What the player gets

A Refinery keeps a separate progress meter for iron, silicon, aluminium and lithium. The mills inside one factory share its separator. Switching goals preserves all four meters. Each complete item goes to its output belt or buffer. The part above 100% rolls over. A mixed line needs an Auto belt to Storage or occasional collection of its other products.

| Feed from an empty separator | Powered time | Whole items | Decision |
| --- | ---: | --- | --- |
| 2 Iron Ore or 2 Silica Ore | 20 s | 1 Iron or 1 Silicon | Use a vein for focused production without water or mixed output. Auto prefers matching ore. |
| 8 Regolith | 20 s | 1 Aluminium | Dry processing works before water infrastructure. |
| 15 Regolith + 1 Water | 20 s | 1 Iron, 1 Silicon, 1 Aluminium | A second load also releases an extra Silicon and Aluminium. |
| 45 Regolith + 3 Water | 60 s | 3 Iron, 4 Silicon, 5 Aluminium, 1 Lithium | One lithium order uses the same time, wear and material as three wet loads. |

A fixed wet order continues to wait for water if ore arrives. Turning off wet fallback permits an ore switch. Ore processing leaves the meters alone. The queue preview uses the saved fractions. Construction planning counts guaranteed whole products only, since separate buildings cannot pool their fractional stock.

## Measurement and game units

The local analogue is Gale crater. [Blake et al., Rocknest, Table 2](https://mars.nasa.gov/files/msl/Science-2013-Blake-.pdf#page=5) reports Portage soil by oxide mass. Converting SiO₂ (42.88%) and Al₂O₃ (9.43%) to their elemental mass gives about 20.04% silicon and 4.99% aluminium. The combined FeO and Fe₂O₃ value (19.19%) implies about 13.4–14.9% elemental iron depending on the mixture. The game uses 14.4%. [The ChemCam lithium survey at Gale](https://agupubs.onlinelibrary.wiley.com/doi/10.1029/2025JE009281) reports typical soil values of 8.1–11.5 ppm. We use 10 ppm (0.001%). These are regional examples. Other constituents, including bound oxygen, have no output in this separator.

One Regolith has a nominal mass of one million parts. Item sizes and separation rates below are gameplay choices. A battery dose is much smaller than a billet. The bars show progress toward the next inventory item.

| Product | Parts in one Regolith | Parts per item | Wet / dry recovered | Item progress per Regolith, wet / dry |
| --- | ---: | ---: | ---: | ---: |
| Iron | 144,000 | 1,000,000 | 50% / 25% | 7.2% / 3.6% |
| Silicon | 200,400 | 1,000,000 | 50% / 25% | 10.02% / 5.01% |
| Aluminium | 49,900 | 310,000 | 80% / 80% | 12.88% / 12.88% |
| Lithium | 10 | 400 | 90% / 50% | 2.25% / 1.25% |

The simulation uses integer parts. Only displayed percentages are rounded down to tenths. It credits a load when its inputs are consumed and its outputs fit. Pausing, previewing or waiting for delivery adds nothing. Saves without remainders start at zero. Packing and redeploying retains them. Dismantling discards them after a warning.

## Craft checks

- **First wind power.** Four dry loads use 32 Regolith. They cover the four Aluminium for an alternator, plus one Iron and one Silicon. The alternator still needs two Wire.
- **Wire and wafers.** One wet mill feeds two presses. Two batches use 30 Regolith and 2 Water, down from 60 and 4 across two mills. Collect 3 Wire, 2 Silicon Wafers and 3 Aluminium. One Silicon stays on the wafer line.
- **Battery.** Three wet loads supply one lithium dose and three Iron. Turn two Iron into three Wire. One Iron, two Wire and the dose pay for the battery, leaving one Wire. The Power Pylon itself has a separate cost.
- **Sustained production.** A filtered Iron belt alone can leave the other metals behind. The quarry regression runs the full 360-unit deposit with mixed output delivery. Paused output belts block a batch only when it would actually need them.

The source of the rates and charge sizes is [RegolithRecovery.ts](../../src/models/machines/RegolithRecovery.ts). [Conservation tests](../../src/tests/features/RegolithRecovery.spec.ts) exercise 10,000 mixed loads, partial work, reloads and interrupted belts.
