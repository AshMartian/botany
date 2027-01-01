import fs from 'node:fs/promises';
import path from 'node:path';
import { chooseOption } from '../ui-select.mjs';
import { uiAuditHelper } from '../ui-audit-helper.mjs';
import { observedRegolith } from './factory-move.mjs';
import { verifyGrade } from './structure-terrain-buffer.mjs';

async function modelAudit(qa) {
 const rows = await qa.page.evaluate(async () => {
  const { BuildRegistry } = await import('/src/models/building/BuildRegistry.ts');
  const { createBuildingModel } = await import('/src/models/building/BuildingModel.ts');
  const { structureSupport } = await import('/src/models/building/StructureSupport.ts');
  const { arrangeFactory } = await import('/src/models/building/Arcology.ts');
  const { presetPlan } = await import('/src/models/building/FloorPlan.ts');
  const Vector3 = window.scene.activeCamera.position.constructor;
  const rows = [];
  const catalog = BuildRegistry.getAllBlueprints();
  for (const bp of catalog) {
   const variants = [bp];
   if (bp.id === 'industrial_factory_01') for (const expansion of [1,2,6]) variants.push({...bp,previewFactoryExpansion:expansion});
   if (bp.proceduralPreset === 'residential_tower') variants.push({...bp,floorPlan:presetPlan()});
   if (bp.id === 'terrain_pad_01') for (const footprint of [{shape:'rectangle',width:8,depth:6},{shape:'round',width:8,depth:6},{shape:'polygon',points:[{x:-4,z:-3},{x:4,z:-3},{x:1,z:3},{x:-4,z:1}]}]) variants.push({...bp,foundationFootprint:footprint});
   for (const [index, variant] of variants.entries()) for (const prefix of ['ghost_', 'placed_']) {
    const root = await createBuildingModel(variant, prefix+bp.id+'_support_audit_'+index, window.scene);
    if (prefix === 'placed_' && variant.previewFactoryExpansion) arrangeFactory(root,[],variant.previewFactoryExpansion);
    const bounds = {min:{x:Infinity,y:Infinity,z:Infinity},max:{x:-Infinity,y:-Infinity,z:-Infinity}};
    const planes = new Map(); let contact = 0;
    for (const mesh of root.getChildMeshes()) {
     const v=mesh.getVerticesData('position')??[], indices=mesh.getIndices()??[];
     mesh.computeWorldMatrix(true);
     const positions=[];
     for(let i=0;i<v.length;i+=3) {
      const p=Vector3.TransformCoordinates(Vector3.FromArray(v,i),mesh.getWorldMatrix()); positions.push(p);
      for(const axis of ['x','y','z']){bounds.min[axis]=Math.min(bounds.min[axis],p[axis]); bounds.max[axis]=Math.max(bounds.max[axis],p[axis]);}
      if(p.y<0.1)contact=Math.max(contact,Math.hypot(p.x,p.z));
     }
     for(let i=0;i<indices.length;i+=3){const [a,b,c]=indices.slice(i,i+3).map(i=>positions[i]);if(!a||!b||!c||a.y>1||a.y<-.01||Math.max(a.y,b.y,c.y)-Math.min(a.y,b.y,c.y)>.0001)continue; const area=Math.abs((b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x))/2; const key=a.y.toFixed(3);planes.set(key,(planes.get(key)??0)+area);}
    }
    rows.push({id:bp.id,variant:index,prefix,source:root.metadata?.modelSource??'shared procedural',prefabRequested:bp.prefabPath??'',support:structureSupport(variant),bounds,contact,planes:[...planes].sort((a,b)=>b[1]-a[1]).slice(0,12)});
    root.dispose(false,false);
   }
  }
  return rows;
 });
 await fs.writeFile(path.join(qa.out,'actual-model-support-audit.json'),JSON.stringify(rows,null,2));
 qa.check('all-catalog-models-measured',rows.length>=60&&rows.every(r=>Number.isFinite(r.bounds.min.y)),{variants:rows.length,prefabs:rows.filter(r=>r.source==='prefab').map(r=>r.id)});
}

async function prepare(qa, blueprint, x, z) {
 const {page,activate}=qa, ui=await qa.world(), market=ui.getByTestId('structure-market');
 if(!(await market.isVisible())) {const back=ui.getByTestId('back-to-market');if(await back.isVisible())await activate(back);else await activate(ui.getByRole('button',{name:'Structures',exact:true}));}
 const card=market.getByTestId('blueprint-'+blueprint);if(qa.touch)await activate(card);else await card.hover();
 await activate(market.getByTestId('build-blueprint-'+blueprint)); await market.waitFor({state:'hidden'});
 const point=await page.evaluate(async({x,z})=>{
  // Projection observes camera and player; UI supplies the pick.
  const state=window.__GAME_DEBUG__.getState(), c=window.scene.activeCamera, V=c.position.constructor, M=window.scene.getTransformMatrix().constructor;
  const p=new V(state.playerPosition.x+x,0,state.playerPosition.z+z);p.y=window.terrainManager.sampleHeightAtEngine(p.x,p.z)?.y??0;
  const out=V.Project(p,M.Identity(),c.getTransformationMatrix(),c.viewport.toGlobal(innerWidth,innerHeight));return{x:out.x,y:out.y};
 },{x,z});
 const hit=await page.evaluate(p=>!!document.elementFromPoint(p.x,p.y)?.closest('[data-testid=world-ground]'),point);
 if(!hit)throw Error('Placement projection covered: '+JSON.stringify(point));
 if(qa.touch)await page.touchscreen.tap(point.x,point.y);else await page.mouse.click(point.x,point.y);
 await page.getByTestId('build-height-control').waitFor();
 await page.waitForFunction(()=>!window.__colonyStores().get('build-height').quoting);
 return ui;
}
async function heights(qa){return qa.page.evaluate(()=>{const h=window.__colonyStores().get('build-height'),b=window.__colonyStores().get('building');return {mode:h.mode,level:h.level,target:h.target,ground:h.ground,floor:h.floor,reference:h.reference,quoting:h.quoting,needed:b.earthworksPreview.regolithNeeded,yield:b.earthworksPreview.regolithYield,canPlace:b.canPlace,canPlan:b.canPlan};});}
async function settle(qa){await qa.page.waitForFunction(()=>!window.__colonyStores().get('build-height').quoting);}
async function capture(qa,label){const {captureUi}=await uiAuditHelper();await captureUi(qa.page,{project:{metadata:{uiAudit:true}},outputPath:n=>path.join(qa.out,n)},label+'.png');await qa.checkpoint(label);}
export default function scenario(options={}) {
 return {mode:'fixture',timeout:420000,location:{latitude:16.875,longitude:-106.875},
 hypothesis:'Build height changes remain unpaid drafts, snap finished floors, quote live earthworks exactly and persist the one paid placement; the same visible elevation grip adjusts utility bends.',
 inventory:{iron:48,wire:20,power_core:4,regolith:200},
 layout:[{name:'factory',blueprint:'industrial_factory_01',x:-15,z:16},{name:'pump',blueprint:'water_extractor_01',x:14,z:4},{name:'tank',blueprint:'water_tank_01',x:14,z:20}],
 async run(qa){
  qa.note('Prepared catalog/model audit and funded feature trial. Fixture structures and pack grants are setup assistance, not a fresh-save strategy result.');
  await modelAudit(qa);
  const {page,activate}=qa;const ui=await qa.world();await activate(ui.getByRole('button',{name:'Zoom out',exact:true}));await activate(ui.getByRole('button',{name:'Zoom out',exact:true}));
  await prepare(qa,'refinery_01',0,12);
  const start=await heights(qa), funds=await observedRegolith(qa);
  await page.getByRole('spinbutton',{name:'Build height offset in metres'}).fill('0.6');await page.getByRole('spinbutton',{name:'Build height offset in metres'}).blur();await settle(qa);
  const raised=await heights(qa);qa.check('explicit-offset-updates-preview',Math.abs(raised.target-raised.ground-.6)<.002,{start,raised});
  qa.check('unpaid-height-draft', (await observedRegolith(qa)).total===funds.total,{funds,after:await observedRegolith(qa)});
  await capture(qa,'raised-building-preview');
  const up=page.getByTestId('height-handle-up');await up.waitFor();const box=await up.boundingBox();
  qa.check('world-handle-touch-target',box.width>=44&&box.height>=44,box);
  await activate(up);await settle(qa);qa.check('handle-tap-raises-tenth',Math.abs((await heights(qa)).target-raised.target-.1)<.002,await heights(qa));
  const beforeDrag=await heights(qa), target=await up.boundingBox();
  await page.mouse.move(target.x+22,target.y+22);await page.mouse.down();await page.mouse.move(target.x+22,target.y-26,{steps:8});await page.keyboard.press('Escape');await page.mouse.up();await settle(qa);
  qa.check('escape-restores-height-draft',Math.abs((await heights(qa)).target-beforeDrag.target)<.002,{beforeDrag,after:await heights(qa)});
  await chooseOption(page.getByRole('combobox',{name:'Match level',exact:true}),'site:'+qa.aliases.factory);await settle(qa);
  const matched=await heights(qa), factory=(await qa.state()).sites.find(s=>s.id===qa.aliases.factory);
  qa.check('matches-factory-finished-floor',Math.abs(matched.target+matched.floor-factory.position.y-.072)<.002,{matched,factory});
  await chooseOption(page.getByRole('combobox',{name:'Match level',exact:true}),'site:'+qa.aliases.factory);await settle(qa);
  qa.check('same-choice-settles',!(await heights(qa)).quoting,await heights(qa));
  for(const [w,h] of [[1280,800],[844,390],[390,844],[320,844]]){await page.setViewportSize({width:w,height:h});await capture(qa,'height-'+w+'x'+h);}
  await page.setViewportSize({width:1280,height:800});
  const before=await qa.state(), paidBefore=await observedRegolith(qa), displayed=await heights(qa);
  qa.log('visible-placement-price',{text:await ui.getByTestId('world-place').locator('..').innerText(),height:await heights(qa)});
  await activate(ui.getByTestId('world-place'));const after=await qa.waitFor(s=>s.sites.length>before.sites.length);const placed=after.sites.find(s=>!before.sites.some(b=>b.id===s.id));qa.aliases.refinery=placed.id;
  qa.check('paid-height-is-preview-height',Math.abs(placed.position.y-matched.target)<.002,{matched,placed});
  await verifyGrade(qa,'refinery','paid-height-grade');const paidAfter=await observedRegolith(qa);qa.check('one-payment-matches-live-regolith-quote',paidBefore.total-paidAfter.total===5+displayed.needed-displayed.yield,{displayed,before:paidBefore,after:paidAfter});
  await prepare(qa,'storage_depot_01',-2,23);const repeat=await heights(qa);qa.check('repeat-preserves-finished-level',Math.abs(repeat.target+repeat.floor-matched.target-matched.floor)<.002,{matched,repeat});
  await chooseOption(page.getByRole('combobox',{name:'Match level',exact:true}),'ground');await settle(qa);qa.check('ground-restores-following',Math.abs((await heights(qa)).target-(await heights(qa)).ground)<.002,await heights(qa));
  await capture(qa,'ground-following-correction');
  await qa.walk();await qa.view('orbit');await capture(qa,'paid-oblique');
 },
 async afterReload(qa,before,after){const id=qa.aliases.refinery;qa.check('chosen-height-survives-reload',Math.abs(before.sites.find(s=>s.id===id).position.y-after.sites.find(s=>s.id===id).position.y)<.001,{before:before.sites.find(s=>s.id===id),after:after.sites.find(s=>s.id===id)});await verifyGrade(qa,'refinery','reloaded-height-grade');}
 };
}
