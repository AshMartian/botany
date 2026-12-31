# Pioneer shuttle and Mars arrival

Pioneer is an uncrewed personal lifting-body shuttle carried by an alternate-history Saturn V in 1986. Ivory thermal panels, a dark tiled belly and three folding fins distinguish the vehicle. Two fins become outriggers; the dorsal fin opens into a stair from the robot cargo tube. Original procedural Babylon assets serve both the opening and the live surface. No external model, launch footage or music is imported.

## Arrival and landing decision

New mission: Play → Saturn V ascent → S-IC and S-II separation → S-IVB departure → shuttle release → compressed Earth–Mars transfer → Mars orbit and interactive landing map → belly-first entry → upright braking → actual terrain touchdown → hatch and stair deployment → Terra A walks out → controls return. Choose landing site and Escape skip to the orbit decision; they never choose coordinates. Reduced-motion preferences bypass the space sequence. Exit mission on the map returns to the main menu without committing a landing. Existing colonies gain their ship without replaying arrival.

The orbit map displays a visible flight path and exaggerated radial geometry sampled from the atlas's live elevation source. Suggested terraces sit above the selected hypothetical planning sea, with contrasting lowlands nearby. This indicates future shoreline potential, not verified present water or a groundwater table. Surface inspection remains available. The player can choose any location, acknowledge unknown elevation/future flooding, or correct the choice after a rejected steep, flooded, occupied or unloaded footprint. Entry is followed by a supported landing near the selected coordinates.

## Surface ship and fuel

The old Unity reference is `/mnt/sammy/GameDev/Cybertruck Sim/Assets/Scripts/Starship/PlayerStarship.cs` and `Assets/Scripts/UI/MapShipController.cs`. Preserve its separate launch, coast, landing, ground target and optional camera-watch concepts, while using the current game's scene, coordinates and input architecture.

M opens the atlas. Set waypoint remains navigation only. Summon ship to me places a visible ground target, flies the unoccupied shuttle to supported nearby terrain and lets the robot continue walking; Watch ship is optional. Approach the landed shuttle to board or refuel. The atlas flight command requires a nearby landed ship or a boarded pilot and shows a fuel quote. The selected travel destination is retained independently of an existing navigation waypoint.

Pioneer begins with 30% reserve. Powered summons and compressed long-range surface hops charge a displayed distance-based budget before launch; skipping cannot refund it. Manual flight burns reserve with actual throttle. One paid batch of 1 Methane + 4 Oxygen adds up to ten percentage points; the interface shows the actual gain near capacity. Existing colony production supplies both resources. Refuelling uses inventory transactions and a durable receipt so retry/reload cannot grant a second batch or charge twice. Empty fuel prevents powered travel; manual flight remains ballistic until ground contact.

## Pilot controls and scope

Drag the flight canvas to rotate the view; use the wheel or a two-finger pinch to zoom. C or the View button cycles Chase, Orbit and Overhead (Top on the compact HUD). These gestures also work during autopilot descent and Watch ship; Return to robot restores walking controls. The deployed stair has a continuous walking surface and ground extension, with foot IK support. Powered approaches lift a brief, bounded dust cloud.

Board ship opens a compact navball, radar altitude, vertical/ground speed, heading, propellant and throttle. W/S pitch, A/D yaw, Q/E roll, Shift/Ctrl increase/decrease throttle, Z full thrust, X cut thrust, T engage/disengage autopilot, L land, M atlas. Touch offers holdable direction pads, a throttle slider and named flight actions. SAS damps angular rates. Manual mode, autopilot, SAS and throttle apply immediately without Save/Apply. Autopilot can take over while airborne using a marked waypoint or the atlas's chosen destination. Land provides a supported recovery; exit is available after touchdown.

The physical integrator models local Mars surface flight with 3.71 m/s² gravity, finite thrust, angular rates, inertia and fuel use. It is not a full orbital propagator. Distant routes use an explicitly compressed surface transfer between animated departure and arrival while terrain streams. The opening transfer diagram compresses months and is not to scale.

## UI decisions and input paths

The player needs arrival context, a deliberate site choice and a physical base for exploration and colony work. Preserve the world while controls provide the next useful action. One direct cinematic escape earns its space; the ordinary HUD becomes hidden/inert only while the robot cannot be controlled. Reuse the existing atlas, option picker and dialog-focus helper rather than creating a parallel navigation UI.

First arrival runs automatically to orbit, then one site selection (optional) and one Land here command; a risk acknowledgement is required only for exposed/unknown choices. Summon is M → Summon ship to me, automatic return to the surface, optional Watch. Boarding is one command beside the parked ship. Full thrust, SAS and autopilot each take one action after boarding. Waypoint selection remains M → choose → Set waypoint. Actual counts, failure/correction, desktop and constrained touch evidence belong in the independent audit.

## Verification and release

Separate asset, cinematic and surface implementers own their modules. An Astra QA owner tests fresh and prepared feature runs through normal controls, with location/assistance distinguished. Another independent Astra UI auditor reviews rendered animation, effects, sequencing, camera continuity, ground/oblique/above views, flight controls, failure recovery and touch layouts. Keep screenshots, videos, saves and traces outside Git.

Run TypeScript, meaningful model/timeline/fuel/persistence/input tests, the full suite, a production build and gameplay checks. Merge current local main; retain unrelated work. Stage only intended files, inspect the staged diff, submit a Local-Release ready commit, wait for the local publisher and report merged/served identities. The crash and return-to-Earth narrative remain future story work.

## Walk-through boarding

Walk up the deployed stairs and cross the supported hatch inward to board automatically. Side/below-hull movement does not board. The shared aimed-target card shows Pioneer, propellant, F Board shuttle and E Refuel with its gas cost. Explicit Board walks the same route and offers Cancel; it adds no confirmation. Exit ship shows Terra A walking back down, then restores ground controls. Ordinary exits do not move the robot directly to the outside endpoint. A fresh press buys one refuel batch; holding the command does not repeat paid purchases.

[Planetary flight and terrain streaming plan](2026-12-31-pioneer-orbital-flight.md) records the current limits and future orbit work.
