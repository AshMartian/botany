import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
async function main(){
const [url,output]=process.argv.slice(2);
if(!url||!output || !['/mnt/sammy/code/.codex-terraform-qa-20261227/','/mnt/sammy/code/.codex-map-cold-20261227/','/home/ash/.codex/visualizations/2026/12/21/01a299b7-c263-76b3-9ba8-8293a8f9a589/map-validation-'].some(root=>output.startsWith(root)))throw Error('Explicit production snapshot URL and external output required.');
await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:process.env.LIVE_MAP_HEADLESS==='1',executablePath:'/usr/bin/chromium-browser',args:['--no-sandbox','--use-gl=angle',`--use-angle=${process.env.LIVE_MAP_ANGLE||'gl'}`,'--enable-webgl','--ignore-gpu-blocklist']});
const context=await browser.newContext({viewport:{width:1280,height:800}}),page=await context.newPage();
const errors=[],failures=[],globeAudits=[];page.on('pageerror',e=>errors.push(e.message));page.on('requestfailed',r=>failures.push({url:r.url(),failure:r.failure()}));
async function auditGlobe(label){
 await page.waitForFunction(()=>{const d=document.querySelector('.planet-canvas')?.liveMapDiagnostics;return d?.overview&&!d.overview.stale&&!d.overview.pending&&!d.overview.error},{},{timeout:60000});
 await page.waitForTimeout(350);
 const screenshot=await page.locator('.planet-canvas').screenshot();
 const colors=await page.evaluate(async encoded=>{
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
  const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
  const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();
  const x=Math.floor(canvas.width*.35),y=Math.floor(canvas.height*.3),w=Math.floor(canvas.width*.3),h=Math.floor(canvas.height*.4);
  const pixels=ctx.getImageData(x,y,w,h).data;let warm=0,bright=0;
  for(let i=0;i<pixels.length;i+=4){const r=pixels[i],g=pixels[i+1],b=pixels[i+2];if(r>40&&r<245&&r>g+8&&g>b+5)warm++;if(r>245&&g>245&&b>245)bright++;}
  return {warm,bright,pixels:w*h};
 },screenshot.toString('base64'));
 globeAudits.push({label,...colors});
 if(colors.warm<1000||colors.bright>=colors.warm)throw Error(`${label}: globe RGB clipped or missing: ${JSON.stringify(colors)}`);
}
async function play(){await page.locator('.play .button').first().click();await page.waitForFunction(()=>{const s=window.__GAME_DEBUG__?.getState();return s?.isPlayerSpawned&&!s.isWorldLoading},{},{timeout:120000});}
try{
 await page.goto(new URL('/?quality=balanced',url).href);await play();
 await page.waitForFunction(()=>window.scene?.textures.find(t=>t.name==='MiniMapUI')?.getControlByName('GuidanceMiniMap')?.metadata?.guidancePlayer?.point,{},{timeout:30000});
 const fixture=await page.evaluate(()=>{
  const scene=window.scene,meta=scene.textures.find(t=>t.name==='MiniMapUI').getControlByName('GuidanceMiniMap').metadata;
  const foot=scene.meshes.find(m=>m.name.startsWith('playerFoot_')).position;
  let best;
  for(const x of [-10,-7,7,10])for(const z of [-10,-7,7,10]){
   const p={x:foot.x+x,z:foot.z+z},h=window.terrainManager.sampleHeightAtEngine(p.x,p.z)?.y;
   const corners=[[-4,-4],[-4,4],[4,-4],[4,4]].map(([a,b])=>window.terrainManager.sampleHeightAtEngine(p.x+a,p.z+b)?.y);
   if(!Number.isFinite(h)||corners.some(q=>!Number.isFinite(q)))continue;
   const grade=Math.max(...corners)-Math.min(...corners);
   if(!best||grade<best.grade)best={grade,position:{...p,y:h},globalPosition:{x:meta.guidancePlayer.point.x+x,y:h,z:meta.guidancePlayer.point.z+z}};
  }
  if(!best)throw Error('Real terrain not loaded');
  return {...best,id:'real-map-visual-habitat',blueprintId:'habitat_dome_01',rotation:{x:0,y:0,z:0,w:1},placedByPlayerId:'visual-fixture'};
 });
 // Calibrate on real, unmodified ground; the saved-layout fixture is inserted before the final Play.
 await page.goto(new URL('/?quality=balanced',url).href);
 await page.evaluate(async value=>{
  const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('game-buildings',1);r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains('placed-structures'))r.result.createObjectStore('placed-structures',{keyPath:'id'})};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
  await new Promise((resolve,reject)=>{const tx=db.transaction('placed-structures','readwrite');tx.objectStore('placed-structures').put(value);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
 },fixture);await play();
 const renderer=await page.locator('#canvas').evaluate(c=>{const gl=c.getContext('webgl2'),e=gl?.getExtension('WEBGL_debug_renderer_info');return e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):null});
 if(!renderer||/swiftshader|llvmpipe|software/i.test(renderer))throw Error('Verified hardware required');
 await page.keyboard.press('b');
 const drone=page.getByTestId('world-build-view');await drone.waitFor();
 await drone.getByRole('button',{name:'Manage',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-testid=world-build-view]')?.getAttribute('data-camera')==='drone');
 for(let i=0;i<3;i++)await drone.getByRole('button',{name:'Zoom out',exact:true}).click();
 await page.waitForTimeout(350);
 await page.screenshot({path:path.join(output,'real-3d-base.png')});
 await drone.getByRole('button',{name:'Done',exact:true}).click();
 await page.getByRole('button',{name:'Open orbital atlas'}).click();
 await page.getByRole('button',{name:/◇.*Habitat|◇.*habitat_dome_01/}).first().click();
 await auditGlobe('before-zoom');
 await page.screenshot({path:path.join(output,'real-globe-base.png')});
 const globe=await page.locator('.planet-canvas').boundingBox();await page.mouse.move(globe.x+globe.width*.5,globe.y+globe.height*.5);
 for(let i=0;i<36;i++){await page.mouse.wheel(0,-160);await page.waitForTimeout(50);if(i===10||i===20)await page.screenshot({path:path.join(output,`real-transition-${i}.png`)});}
 const surface=page.locator('.surface-survey');await surface.waitFor();
 for(let i=0;i<12&&Number(await surface.getAttribute('data-detail-span'))<64;i++)await page.getByRole('button',{name:'Zoom out on surface'}).click();
 for(let i=0;i<20&&Number(await surface.getAttribute('data-detail-span'))>96;i++)await page.getByRole('button',{name:'Zoom in on surface'}).click();
 await page.locator('.water-settings > summary').click();
 await page.getByRole('checkbox',{name:'Show potential inundation'}).uncheck();
 await page.waitForFunction(()=>{const s=document.querySelector('.surface-survey');return s?.dataset.mapRefinement==='fine'&&Number(s?.dataset.mapNative)>0},{},{timeout:60000});
 await page.waitForFunction(()=>{const c=document.querySelector('.surface-survey canvas'),d=c?.liveMapSnapshot?.().diagnostics;return d&&d.pending===0&&d.active===0&&d.queued===0},{},{timeout:60000});
 // Refinement acceptance precedes its180ms visual crossfade. Audit settled pixels.
 await page.waitForTimeout(350);
 await page.screenshot({path:path.join(output,'real-surface-base.png')});
 const state=await surface.locator('canvas').evaluate(c=>{const s=c.liveMapSnapshot();return {view:s.view,diagnostics:s.diagnostics,tiles:s.tiles.map(t=>({key:t.key,coverage:t.coverage,heightMin:Math.min(...t.heights),heightMax:Math.max(...t.heights)}))}});
 for(let i=0;i<6&&Number(await surface.getAttribute('data-detail-span'))>20;i++)await page.getByRole('button',{name:'Zoom in on surface'}).click();
 await page.getByRole('button',{name:'Locate player',exact:true}).click();
 await page.waitForFunction(()=>{const c=document.querySelector('.surface-survey canvas'),s=c?.liveMapSnapshot?.();return document.querySelector('.surface-survey')?.dataset.mapRefinement==='fine'&&s&&s.diagnostics.pending===0&&s.diagnostics.active===0&&s.diagnostics.queued===0},{},{timeout:60000});
 await page.waitForTimeout(350);
 await page.screenshot({path:path.join(output,'real-surface-close.png')});
 const closeView=await surface.locator('canvas').evaluate(c=>{const s=c.liveMapSnapshot();return {view:s.view,diagnostics:s.diagnostics,tiles:s.tiles.map(t=>({key:t.key,bounds:t.bounds,width:t.width,height:t.height,coverage:t.coverage}))}});
 await page.mouse.move(globe.x+globe.width*.5,globe.y+globe.height*.5);
 for(let i=0;i<45&&await surface.isVisible();i++){await page.mouse.wheel(0,180);await page.waitForTimeout(50);}
 // Finish the trip to the whole planet, beyond the close-globe handoff boundary.
 for(let i=0;i<20;i++){await page.mouse.wheel(0,180);await page.waitForTimeout(50);}
 await auditGlobe('after-roundtrip');
 await page.screenshot({path:path.join(output,'real-globe-return.png')});
 await writeFile(path.join(output,'report.json'),JSON.stringify({scope:'Real source assets, seeded saved building calibrated to actual terrain. Uncalibrated visual audit; no device FPS claim.',url,fixture,renderer,state,closeView,globeAudits,errors,failures},null,2));
 if(errors.length)throw Error(errors.join('\n'));
 console.log('Real-source visual captures completed',JSON.stringify({renderer,range:state.tiles.map(t=>t.heightMax-t.heightMin),errors:errors.length}));
}catch(error){
 const diagnosis=await page.evaluate(()=>{
  const s=document.querySelector('.surface-survey'),c=s?.querySelector('canvas'),g=c?.liveMapDiagnostics,d=typeof g==='function'?g():g,v=c?.liveMapSnapshot?.();
  return {dataset:s?{...s.dataset}:null,diagnostics:d,view:v?.view,tiles:v?.tiles.map(t=>({key:t.key,bounds:t.bounds,width:t.width,height:t.height,revision:t.revision,coverage:t.coverage,stale:t.stale,error:t.error})),viewport:{width:innerWidth,height:innerHeight},status:s?.querySelector('[role=status]')?.textContent};
 }).catch(e=>({diagnosticError:e.message}));
 await writeFile(path.join(output,'failure-diagnostics.json'),JSON.stringify({scope:'Uncalibrated host-concurrent functional failure evidence',error:{name:error.name,message:error.message},diagnosis,errors,failures},null,2));
 await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>undefined);
 throw error;
}finally{await context.close();await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
