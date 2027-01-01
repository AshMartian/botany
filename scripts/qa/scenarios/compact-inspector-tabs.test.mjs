import test from 'node:test';
import assert from 'node:assert/strict';
import {mapCompactStorage,compactInputContract} from './compact-inspector-tabs.mjs';
test('origin copy preserves all database/localStorage/cookie payloads and refuses wrong origin before UI',()=>{
 const storage={cookies:[{name:'session',value:'keep',domain:'public.test'}],origins:[{origin:'https://public.test:4175',localStorage:[{name:'clock',value:'123'}],indexedDB:[{name:'game',stores:[{name:'records',records:[{key:'playerGlobalPosition',value:'actual durable pose'}]}]}]}]};
 const before=structuredClone(storage);
 const mapped=mapCompactStorage(storage,'https://public.test:4175','http://127.0.0.1:4897');
 assert.deepEqual(storage,before);assert.notEqual(mapped,storage);
 assert.equal(mapped.origins[0].origin,'http://127.0.0.1:4897');
 assert.deepEqual(mapped.cookies,storage.cookies);assert.deepEqual(mapped.origins[0].indexedDB,storage.origins[0].indexedDB);assert.deepEqual(mapped.origins[0].localStorage,storage.origins[0].localStorage);
 let openedUI=false;
 assert.throws(()=>{mapCompactStorage(storage,'https://wrong.test','http://127.0.0.1:4897');openedUI=true;},/declared public origin/);
 assert.equal(openedUI,false);
});
test('retained input requires actual sites, complete custody and submillimetre horizontal pose',()=>{
 const a={processor:'B',pylon:'P'},state={sites:[{id:'B',blueprintId:'replicator',globalPosition:{x:1,z:2},rotation:0},{id:'P',blueprintId:'pylon'}],inventory:[{id:'iron',quantity:2}],production:{units:{B:{batches:1}},ore:{spent:8}},geographicPlayer:{x:1,y:2,z:3}};
 assert.equal(compactInputContract(state,state,a).valid,true);
 for(const change of [s=>s.sites=[],s=>s.production.units.B.batches++,s=>s.inventory[0].quantity++,s=>s.geographicPlayer.x+=.01]){
  const wrong=structuredClone(state);change(wrong);assert.equal(compactInputContract(wrong,state,a).valid,false);
 }
 const grounded=structuredClone(state);grounded.geographicPlayer.y+=.001;assert.equal(compactInputContract(grounded,state,a).valid,true);
});
