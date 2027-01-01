import { readFileSync } from 'node:fs';
import {
  requireContinuation,
  nativeReady,
  settlePlayerSave,
} from './conveyor-common.mjs';
import {
  recordWorldCardIdentity,
  worldCardCustody,
} from './visual-performance-world-card.mjs';

/** Origin is browser storage routing, never a reconstructed pose or game payload. */
export function mapCompactStorage(storage, from, to) {
  if(storage.origins.length!==1 || storage.origins[0].origin!==from)
    throw Error('Expected exactly the declared public origin before any browser/UI.');
  const mapped=structuredClone(storage);
  mapped.origins[0].origin=to;
  const payload=(s)=>JSON.stringify({cookies:s.cookies,origins:s.origins.map(({origin,...data})=>data)});
  if(payload(mapped)!==payload(storage))throw Error('Origin mapping changed a saved payload.');
  return mapped;
}
export function compactInputContract(actual, expected, aliases) {
  const sitesPresent=['processor','pylon'].every(name=>!!aliases[name]&&actual.sites.some(site=>site.id===aliases[name]));
  const custodyExact=JSON.stringify(worldCardCustody(actual))===JSON.stringify(worldCardCustody(expected));
  const horizontalGap=Math.hypot(actual.geographicPlayer.x-expected.geographicPlayer.x,actual.geographicPlayer.z-expected.geographicPlayer.z);
  return {valid:sitesPresent&&custodyExact&&horizontalGap<.001,sitesPresent,custodyExact,horizontalGap,
    scope:'Exact retained production/pack/anchors and horizontal pose. Y may settle naturally on cold terrain; no position write.'};
}

async function selectOption(qa, control, value) {
  await qa.activate(control);
  await qa.activate(qa.page.locator('#' + (await control.getAttribute('aria-controls')))
    .locator('[role=option][data-value=' + JSON.stringify(value) + ']'));
}
async function openStation(qa, name) {
  const { page, activate: a } = qa;
  const panel = page.getByTestId('building-inspector');
  if (await panel.isVisible()) await a(panel.getByRole('button', {name:'Close building inspector',exact:true}));
  const ui = await qa.world();
  await a(ui.getByRole('button', {name:'Manage',exact:true}));
  await a(ui.getByTestId('world-flow'));
  await selectOption(qa,page.getByRole('combobox',{name:'Find machine or route',exact:true}),qa.aliases[name]);
  await a(page.getByRole('button',{name:'Manage station',exact:true}));
  await panel.waitFor();
  const active = await page.evaluate(() => window.__colonyStores().get('building-inspector').activeId);
  const state = await qa.state();
  const expectedTitle = state.colony.names?.[qa.aliases[name]];
  const renderedTitle = (await panel.locator('h2').innerText()).trim();
  qa.check('native-drone-inspector-target-' + name,
    active === qa.aliases[name] && !!expectedTitle && renderedTitle === expectedTitle,
    {active,expected:qa.aliases[name],expectedTitle,renderedTitle,entry:'Flow -> Manage station (not on-foot Console)'});
  return panel;
}
async function tabMeasurements(qa,panel,label,count) {
  // Wait for rendered layout, without accepting a transient hidden wrapper.
  const samples=[];
  for(let n=0;n<3;n++) {
    samples.push(await panel.evaluate(async(el)=>{
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const r=el.getBoundingClientRect();
      return {viewport:{w:innerWidth,h:innerHeight},panel:{x:r.x,y:r.y,w:r.width,h:r.height,
        inside:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
        overflow:el.scrollWidth-el.clientWidth},
        tabs:[...el.querySelectorAll('[role=tab]')].map(button=>{
          const b=button.getBoundingClientRect(),span=button.querySelector('span');
          const range=document.createRange();range.selectNodeContents(span);
          const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0);
          const lines=new Set(rects.map(r=>Math.round(r.top*2)/2)).size;
          const style=getComputedStyle(span);
          const icons=[...button.querySelectorAll('svg.build-icon')].map(icon=>{const r=icon.getBoundingClientRect();return {display:getComputedStyle(icon).display,x:r.x,y:r.y,w:r.width,h:r.height,bottom:r.bottom};});
          return {label:span.textContent.trim(),x:b.x,y:b.y,w:b.width,h:b.height,
            icons,fontSize:parseFloat(style.fontSize),selected:button.getAttribute('aria-selected'),focused:document.activeElement===button,focusVisible:button.matches(':focus-visible'),outline:getComputedStyle(button).outline,lines,textRects:rects.map(r=>({x:r.x,y:r.y,w:r.width,h:r.height})),
            inside:b.x>=0&&b.y>=0&&b.right<=innerWidth&&b.bottom<=innerHeight,
            textInside:rects.every(r=>r.x>=b.x&&r.right<=b.right&&r.y>=b.y&&r.bottom<=b.bottom),
            hit:button.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)),
            overflow:button.scrollWidth-button.clientWidth};
        })};
    }));
    if(n<2)await qa.page.waitForTimeout(125);
  }
  qa.check(label,samples.every(s=>s.panel.w>0&&s.panel.h>0&&s.panel.inside&&s.panel.overflow<=1&&
    s.tabs.length===count&&s.tabs.every(t=>t.w>=44&&t.h>=44&&t.fontSize>=11&&t.inside&&t.hit&&t.overflow<=1)),samples);
  qa.check(label + '-singleline', samples.every(s=>s.tabs.every(t=>t.lines===1&&t.textInside)),samples);
  qa.check(label + '-icon-layout',samples.every(s=>s.tabs.every(t=>t.icons.length===1&&(s.viewport.h<=450?t.icons.every(i=>i.display==='none'&&i.w===0&&i.h===0):s.viewport.w<=360?t.icons.every(i=>i.display!=='none'&&i.w>0&&i.h>0&&i.bottom<=Math.min(...t.textRects.map(r=>r.y))):true))),samples);
  await qa.checkpoint(label);
}
export default function(options={}) {
  requireContinuation(options);
  return {
    mode:'fixture',touch:true,timeout:300000,
    hypothesis:'The same retained colony inspector has readable single-line whole-word tabs with44px targets at320px and shortheight, preserving UI drafts across stations without ordering or spending resources.',
    async run(qa) {
      await nativeReady(qa);
      await recordWorldCardIdentity(qa,options,'compact-tabs-source-before');
      const initial=await qa.state();
      if(options['expected-input-state']) {
        const expected=JSON.parse(readFileSync(options['expected-input-state'],'utf8'));
        const boundary=compactInputContract(initial,expected,qa.aliases);
        qa.check('actual-retained-input-before-world-UI',boundary.valid,{...boundary,expectedFile:options['expected-input-state'],actualPose:initial.geographicPlayer,expectedPose:expected.geographicPlayer});
      }
      qa.check('retained-B-and-pylon',['processor','pylon'].every(name=>!!qa.aliases[name]&&initial.sites.some(site=>site.id===qa.aliases[name])),{aliases:qa.aliases,sites:initial.sites});
      const profiles=options['red-probe']==='true'?[{width:320,height:568}]:[{width:320,height:568},{width:320,height:390},{width:390,height:844},{width:844,height:390},{width:1280,height:820}];
      qa.note('One true-touch context;1280 captures are desktop-sized touch geometry, not desktop mouse input. Five-profile300sUI budget; no material work.');
      for(const viewport of profiles) {
        await qa.page.setViewportSize(viewport);
        qa.log('compact-tab-viewport',viewport);
        const panel=await openStation(qa,'processor');
        await qa.activate(panel.getByRole('tab',{name:'Operate',exact:true}));
        await selectOption(qa,panel.getByRole('combobox',{name:'Building task',exact:true}),'orders');
        const quantity=panel.getByRole('spinbutton',{name:'Batches',exact:true});
        await tabMeasurements(qa,panel,'B-entry-tabs-' + viewport.width + '-' + viewport.height,4);
        await quantity.fill('7');
        const recipe=await panel.getByRole('combobox',{name:'Automatic recipe',exact:true}).getAttribute('data-value');
        await tabMeasurements(qa,panel,'B-tabs-' + viewport.width + '-' + viewport.height,4);
        if(viewport.width===1280) {
          const operate=panel.getByRole('tab',{name:'Operate',exact:true});
          await operate.focus();
          qa.log('declared-keyboard-focus-setup',{target:'Operate tab',setup:'programmatic focus only',scope:'desktop-sized touch context, not mouse or full Tab navigation'});
          await qa.page.keyboard.press('ArrowRight');
          const inventory=panel.getByRole('tab',{name:'Inventory',exact:true});
          const focused=await inventory.evaluate(el=>({focused:document.activeElement===el,focusVisible:el.matches(':focus-visible'),selected:el.getAttribute('aria-selected')}));
          qa.check('native-arrow-Inventory-focus-visible',focused.focused&&focused.focusVisible&&focused.selected==='true',focused);
          await tabMeasurements(qa,panel,'keyboard-focused-Inventory-tabs-1280-820',4);
          await qa.page.keyboard.press('ArrowLeft');
          qa.check('native-arrow-return-Operate-draft-retained',await operate.getAttribute('aria-selected')==='true'&&await quantity.inputValue()==='7'&&await panel.getByRole('combobox',{name:'Automatic recipe',exact:true}).getAttribute('data-value')===recipe,{draftBatches:await quantity.inputValue(),recipe});
          qa.log('compact-tabs-native-key-counts',{ArrowRight:1,ArrowLeft:1,total:2,setupFocus:1});
        }
        await qa.activate(panel.getByRole('tab',{name:'Connections',exact:true}));
        qa.check('native-Connections-selected-' + viewport.width + '-' + viewport.height,await panel.getByRole('tab',{name:'Connections',exact:true}).getAttribute('aria-selected')==='true',{});
        await tabMeasurements(qa,panel,'B-Connections-tabs-' + viewport.width + '-' + viewport.height,4);
        await qa.activate(panel.getByRole('tab',{name:'Inventory',exact:true}));
        qa.check('native-Inventory-selected-' + viewport.width + '-' + viewport.height,await panel.getByRole('tab',{name:'Inventory',exact:true}).getAttribute('aria-selected')==='true',{});
        await qa.activate(panel.getByRole('tab',{name:'Operate',exact:true}));
        qa.check('B-draft-after-tabs-' + viewport.width + '-' + viewport.height,
          await quantity.inputValue()==='7'&&await panel.getByRole('combobox',{name:'Automatic recipe',exact:true}).getAttribute('data-value')===recipe,
          {batches:await quantity.inputValue(),recipe});
        const pylon=await openStation(qa,'pylon');
        await tabMeasurements(qa,pylon,'pylon-tabs-' + viewport.width + '-' + viewport.height,3);
        const returned=await openStation(qa,'processor');
        const actualRecipe=await returned.getByRole('combobox',{name:'Automatic recipe',exact:true}).getAttribute('data-value');
        qa.check('B-draft-after-station-return-' + viewport.width + '-' + viewport.height,
          await returned.getByRole('tab',{name:'Operate',exact:true}).getAttribute('aria-selected')==='true'&&await quantity.inputValue()==='7'&&actualRecipe===recipe,
          {batches:await quantity.inputValue(),expectedRecipe:recipe,actualRecipe});
        qa.check('UI-only-no-production-change-' + viewport.width + '-' + viewport.height,
          JSON.stringify(worldCardCustody(initial))===JSON.stringify(worldCardCustody(await qa.state())),{});
      }
      const panel=qa.page.getByTestId('building-inspector');
      await qa.activate(panel.getByRole('button',{name:'Close building inspector',exact:true}));
      await qa.walk();
      await settlePlayerSave(qa);
      await qa.checkpoint('compact-tabs-natural-save-no-resource-work');
    },
    async afterReload(qa,before) {
      await nativeReady(qa);
      await recordWorldCardIdentity(qa,options,'compact-tabs-source-after-reload');
      const after=await qa.state();
      qa.check('compact-tabs-exact-custody-reload',JSON.stringify(worldCardCustody(before))===JSON.stringify(worldCardCustody(after)),{});
      qa.check('compact-tabs-exact-horizontal-pose',Math.hypot(before.geographicPlayer.x-after.geographicPlayer.x,before.geographicPlayer.z-after.geographicPlayer.z)<.001,
        {before:before.geographicPlayer,after:after.geographicPlayer});
      await qa.checkpoint('compact-tabs-reload-verified');
    },
  };
}
