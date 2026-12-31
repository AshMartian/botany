# Outdoor production examples

These examples are building plans, not prebuilt structures: place each machine on suitable ground, pay for each connection, and use the machine panels to configure its work. Leave room for the machine footprints and their terrain work; the construction preview is authoritative on slopes, near excavations and around other routes. A pipe junction does not level the ground and can fit closer to machines, but may not overlap a footprint, conveyor, excavation support or incompatible fluid.

For a compact pair, two outdoor replicators 4.5 m apart center-to-center leave room for a junction midway between them on clear ground. Each replicator has a 1.5 m footprint radius and the junction has a 0.45 m radius; the fitting retains a 0.25 m clearance. The placement test covers this geometry and rejects a fitting moved into a machine. Place the replicators before the fitting: ordinary machine placement still reserves about 1 m for terrain work. Conveyors need their own clear corridor, so a fitting directly on a crossing belt remains blocked.

## 1. Water reserve

`Scanned ice → water extractor → water tank`

Scan nearby ground for water, put the extractor where its intake cells have water, and connect it to a tank with a water pipe. Supply power to the extractor. The tank buffers production for periods when extraction is unavailable. Check the extractor's remaining water and the tank's level; an empty or exhausted intake cannot refill it.

## 2. Regolith to wire

```text
Scanned ice → extractor → junction → refinery → automatic belt → replicator
                              ↑             ↑
                     optional tank      regolith supply
```

Place the extractor and refinery, then connect their water ports. To add a tank later, tap the existing water pipe in Pipe mode, place the junction, then connect the tank to it. Supply the refinery with regolith, either by hand or from an excavator on a conveyor; connect the refinery to the replicator with an automatic belt. Enable the refinery's automatic production and regolith fallback, and set a wire production goal at the replicator. Supply power where the machine panels require it.

Each wet iron batch consumes 15 regolith and 1 L of water for 1 iron; the wire recipe needs 2 iron. An automatic refinery can buffer an extra litre for a later batch. Check the machine status and the belt's direction or paused state if the goal waits. The automated test in `RefineryWater.spec.ts` exercises the water junction, wet refinery, conveyor and completed wire goal together with staged regolith; it does not simulate physically excavating that regolith.

## 3. Solar-cell supply chain

```text
Ore source → automatic belt → refinery → automatic belt → replicator → solar cells
                                      ↗              ↖
                          iron + silica ore      production goal
```

Supply iron ore and silica ore to an automatic refinery. Set a solar-cell goal at the replicator and use automatic belts so intermediate materials can share the belt rather than requiring a separate belt per solid. The goal coordinates iron, silicon, wire and silicon wafers. Smelting each iron or silica batch consumes two units of its ore and does not need water; provide a water pipe and enable regolith fallback only if using wet recovery instead. Supply power and a place to collect the completed cells. The production-goal test checks the multi-step recipe and automatic belt flow with staged ore.

## Shared-route limits

Junctions join water to water or one gas to the same gas. Different fluids do not share a junction or an identical connection between the same two machines. Parallel fluid lanes need independent endpoints, settings, clear selection and collision geometry; drawing a thicker single pipe would not provide those guarantees. Pipes and conveyors also remain physical obstacles for placement: keep their corridors clear and use the preview to find a safe junction position.

A future bundled conduit can share a visible corridor while keeping a separately paid, selectable line and flow setting for each fluid. Its junction must split only the chosen fluid channel and leave neighboring channels intact. That needs changes to duplicate-connection validation, lane rendering and picking, collision checks, save compatibility and junction splicing together; until then, use separate routes and junctions for each fluid.
