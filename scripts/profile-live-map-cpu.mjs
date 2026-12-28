import {chromium} from '@playwright/test';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {serveBuild} from './bench/server.mjs';
import {initializeContext,fixtureAssets,HARDWARE_FLAGS,rendererInfo} from './bench/browser.mjs';
import {setupScenario} from './bench/scenarios.mjs';
const [control,candidate,output]=process.argv.slice(2);
if(!control||!candidate||!output?.startsWith('/mnt/sammy/code/.codex-terraform-qa-20261227/'))throw Error('Immutable control, candidate, external output required.');
await mkdir(output,{recursive:true});const assets=await fixtureAssets();
for(const [name,directory] of [['control',control],['candidate',candidate]]){
 const server=await serveBuild(directory);let browser,context;
 try{
  browser=await chromium.launch({headless:false,executablePath:'/usr/bin/chromium-browser',args:[...HARDWARE_FLAGS,'--ignore-gpu-blocklist']});
  const app=await initializeContext(browser,{name:'tablet',viewport:{width:1024,height:768},deviceScaleFactor:2,hasTouch:true,isMobile:true},{seed:42,url:server.url,assets});context=app.context;
  await app.cdp.send('Emulation.setCPUThrottlingRate',{rate:4.2});
  await setupScenario(app.page,{scenarioId:'starter',seed:42,url:server.url,quality:'low',isolatedContext:true});
  const renderer=await rendererInfo(app.page);if(renderer.kind!=='hardware')throw Error('Hardware renderer unavailable');
  await app.cdp.send('Profiler.enable');await app.cdp.send('Profiler.setSamplingInterval',{interval:1000});await app.cdp.send('Profiler.start');
  const start=Date.now();await app.page.keyboard.press('m');await app.page.locator('.orbital-map').waitFor();
  await app.page.waitForTimeout(3000);const {profile}=await app.cdp.send('Profiler.stop');
  const self=new Map();for(let i=0;i<(profile.samples?.length||0);i++){const id=profile.samples[i];self.set(id,(self.get(id)||0)+(profile.timeDeltas?.[i]||0));}
  const top=profile.nodes.map(n=>({function:n.callFrame.functionName,url:n.callFrame.url,line:n.callFrame.lineNumber,column:n.callFrame.columnNumber,selfMs:(self.get(n.id)||0)/1000})).filter(n=>n.selfMs>0).sort((a,b)=>b.selfMs-a.selfMs).slice(0,50);
  await writeFile(path.join(output,`${name}.cpuprofile`),JSON.stringify(profile));await writeFile(path.join(output,`${name}-summary.json`),JSON.stringify({scope:'Uncalibrated main-thread CPU diagnostic; sampling changes timings. No device or baseline acceptance.',renderer,elapsedMs:Date.now()-start,top},null,2));
  console.log(name,JSON.stringify(top.slice(0,12)));
 }finally{await context?.close();await browser?.close();await server.close();}
}
