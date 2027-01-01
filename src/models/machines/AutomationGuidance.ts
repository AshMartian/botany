/** Read-only setup guidance; machine status and transaction validation remain authoritative. */
export function gatheringAdvice(name: string): string {
  switch (name.toLowerCase()) {
    case 'mycelium culture':
      return 'Staff a Biological Research Center. Collect the starter culture after 18 research points.';
    case 'dome spore':
      return 'Feed a Mycelium Bed to 35% quality, then collect a spore at 42 research points or harvest a mature living dome.';
    case 'biomass':
      return 'Collect Biomass after a soy harvest at a Hydroponic Garden.';
    case 'spoiled food':
      return 'Food spoils after three warm sols. Route it to a Bio Digester.';
    case 'enriched soil':
      return 'Combine regolith and nutrients in a Soil Reclaimer.';
    case 'food':
      return 'Harvest surplus soy at a Hydroponic Garden.';
    case 'nutrients':
      return 'Supply a Bio Digester with water and spoiled food or biomass.';
    case 'soil':
      return 'Reclaim regolith with biomass or habitat waste, or dig fertile ground.';
    case 'iron':
      return 'Collect loose surface Iron. A Pickaxe also mines fixed iron deposits; surveyed Iron Ore is the later refining route.';
    case 'aluminium':
    case 'aluminum':
      return 'Collect pale layered surface Aluminium; loose pieces need no tool. Alternatively recover 1 Aluminium from 8 Regolith at a Refinery without water, silicon or an external power grid.';
    case 'regolith':
      return 'Hand-craft a Survey Shovel from 2 loose Iron, equip it and dig surface Regolith to start. For repeat collection, power Terr-C on a fresh site and haul its output to Storage with Terr-D.';
    case 'iron ore':
    case 'silica ore':
      return 'Equip a Portable Scanner and survey the ground. Recover ore with a Field Auger, or power Terr-C beside a known vein, 6–24 m from its marker, choose the ore in Operate, then haul it to a Refinery. Terr-C switches veins when one runs out.';
    case 'water ice':
    case 'frozen co₂':
    case 'frozen co2':
      return 'Find exposed polar deposits. Power Terr-E on the deposit and save a separate cargo route for each collected resource. Surface supplies are finite.';
    default:
      return 'Use the recipe steps below. Load the inputs into a processor, save its order, and provide power; collect or route the result into Storage.';
  }
}
