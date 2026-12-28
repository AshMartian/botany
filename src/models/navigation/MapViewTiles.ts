import type { MapPoint } from './AtlasCoordinates';
import type { LiveMapRect } from './LiveMapTypes';
import WorldManager from '@/models/terrain/WorldManager';
/** Shared integer edges prevent Canvas2D from alpha-blending two fractional tile
 * borders against the backdrop. This only snaps presentation within half a pixel. */
export function mapImageRect(left: number, top: number, width: number, height: number) {
  const pixel = (value: number) => Math.round(Math.round(value * 1e6) / 1e6);
  const x = pixel(left), y = pixel(top);
  return { left: x, top: y, width: pixel(left + width) - x, height: pixel(top + height) - y };
}
export function mapTileInView(tile: LiveMapRect, center: MapPoint, span: number, aspect: number, latitudeScale: number): boolean {
  const copy = tile.x + Math.round((center.x-tile.x-tile.width/2)/WorldManager.WORLD_WIDTH)*WorldManager.WORLD_WIDTH;
  const halfX=span/(2*Math.max(.001,latitudeScale)),halfZ=span*Math.max(.001,aspect)/2;
  return copy<center.x+halfX && copy+tile.width>center.x-halfX && tile.z<center.z+halfZ && tile.z+tile.height>center.z-halfZ;
}
export function mapTilesOverlap(a:LiveMapRect,b:LiveMapRect):boolean {
  const meets=(x:number)=>x<=b.x+b.width && x+a.width>=b.x && a.z<=b.z+b.height && a.z+a.height>=b.z;
  return meets(a.x)||meets(a.x-WorldManager.WORLD_WIDTH)||meets(a.x+WorldManager.WORLD_WIDTH);
}
export function mapTilePriority(tile:LiveMapRect,center:MapPoint,span:number,aspect:number,latitudeScale:number):number {
  const x=tile.x+tile.width/2+Math.round((center.x-tile.x-tile.width/2)/WorldManager.WORLD_WIDTH)*WorldManager.WORLD_WIDTH;
  return (mapTileInView(tile,center,span,aspect,latitudeScale)?0:1e12)+(x-center.x)**2+(tile.z+tile.height/2-center.z)**2;
}
