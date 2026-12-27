/** Read-only scene probe. Motion trials use a detached copy, never a live actor. */
export async function readOreNavigation(page){return page.evaluate(async()=>{
const {useProductionStore}=await import('/src/stores/productionStore.ts'),{useBuildingStore}=await import('/src/stores/buildingStore.ts');
const {sceneGroundNavigation}=await import('/src/services/RoverService.ts'),{worldPosition}=await import('/src/models/machines/Spatial.ts');
const {BuildRegistry}=await import('/src/models/building/BuildRegistry.ts'),{planDockRoute,segmentClear,ROVER_DRIVE}=await import('/src/models/machines/GroundNavigation.ts');
const {advanceGroundMotion}=await import('/src/models/machines/HaulJob.ts');
const p=useProductionStore().data,sites=useBuildingStore().placedBuildings,nav=sceneGroundNavigation(window.scene),rows=[];
for(const rover of sites.filter(s=>s.blueprintId==='hauler_01')){
const u=p.units[rover.id];if(!u?.motion)continue;const from=u.motion.position,goal=sites.find(s=>s.id===(u.cargo?u.destinationId:u.sourceId));if(!goal)continue;
const obstacles=sites.filter(s=>s.id!==rover.id).map(s=>{const v=s.blueprintId==='hauler_01'?(p.units[s.id]?.motion?.position??worldPosition(s,nav.engineOrigin)):worldPosition(s,nav.engineOrigin);return{id:s.id,x:v.x,z:v.z,radius:s.blueprintId==='hauler_01'?ROVER_DRIVE.radius:(BuildRegistry.getById(s.blueprintId)?.footprintRadius??2)};});
const environment={...nav.ground,obstacles:[...obstacles,...nav.ground.obstacles],bounds:{center:worldPosition(rover,nav.engineOrigin),radius:80}};
const foundation=sites.find(s=>s.id===goal.foundationId),dockSite=foundation?.blueprintId==='terrain_pad_01'?foundation:goal,d=worldPosition(dockSite,nav.engineOrigin),dock={x:d.x,z:d.z,radius:BuildRegistry.getById(dockSite.blueprintId)?.footprintRadius??2};
const plan=planDockRoute(from,dock,environment),motion=JSON.parse(JSON.stringify(u.motion));motion.path=plan.points;motion.waypoint=1;
const result=plan.status==='ready'?advanceGroundMotion(motion,1,environment):null;
rows.push({id:rover.id,origin:nav.engineOrigin,status:u.status,from,home:worldPosition(rover,nav.engineOrigin),dock,plan,probe:{result,position:motion.position,waypoint:motion.waypoint},nearbyObstacles:environment.obstacles.map(o=>({...o,gap:Math.hypot(o.x-from.x,o.z-from.z)-o.radius-ROVER_DRIVE.radius-ROVER_DRIVE.clearance})).filter(o=>o.gap<8),samples:Array.from({length:9},(_,i)=>{const t=i/8,b=plan.points[1]??from,q={x:from.x+(b.x-from.x)*t,z:from.z+(b.z-from.z)*t};return{...q,y:environment.sample(q),clear:segmentClear(from,q,environment)};})});
}
return rows;
});}
