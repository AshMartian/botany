import {expect,it} from 'vitest';
import {mapImageRect,mapTileInView,mapTilePriority,mapTilesOverlap} from '@/models/navigation/MapViewTiles';
it('shares opaque pixel borders across adjoining tiles at fractional pan and zoom positions',()=>{
  for(const offset of [-375.5,-.13,0,.5,103.123456])for(const size of [73.375,335.5,507.123456]){
    const a=mapImageRect(offset,offset,size,size);
    const right=mapImageRect(offset+size+1e-10,offset,size,size);
    const below=mapImageRect(offset,offset+size-1e-10,size,size);
    expect(a.left+a.width).toBe(right.left);expect(a.top+a.height).toBe(below.top);
    expect([a.left,a.top,a.width,a.height].every(Number.isInteger)).toBe(true);
    expect(Math.abs(a.left-offset)).toBeLessThanOrEqual(.500001);
  }
});
it('prioritizes the actual current base before neighbouring prefetch tiles',()=>{const center={x:3751,z:3734};const tiles=Array.from({length:9},(_,i)=>({x:(28+i%3)*128,z:(28+Math.floor(i/3))*128,width:128,height:128}));tiles.sort((a,b)=>mapTilePriority(a,center,80,.7,1)-mapTilePriority(b,center,80,.7,1));expect(tiles[0]).toEqual({x:3712,z:3712,width:128,height:128});});
it('includes only the viewport tiles and respects high-latitude width and tall touch screens',()=>{const tile={x:128,z:128,width:128,height:128};expect(mapTileInView(tile,{x:192,z:192},16,.7,1)).toBe(true);expect(mapTileInView({x:0,z:0,width:128,height:128},{x:192,z:192},16,.7,1)).toBe(false);expect(mapTileInView({x:128,z:256,width:128,height:128},{x:192,z:245},32,2.5,1)).toBe(true);expect(mapTileInView({x:0,z:128,width:128,height:128},{x:192,z:192},32,1,.1)).toBe(true);});
it('finds the nearest longitude copy without mirroring tile axes',()=>{const edge={x:18304,z:100,width:128,height:128};expect(mapTileInView(edge,{x:4,z:150},40,1,1)).toBe(true);expect(mapTilesOverlap(edge,{x:-10,z:120,width:20,height:20})).toBe(true);expect(mapTilesOverlap(edge,{x:200,z:120,width:20,height:20})).toBe(false);});
