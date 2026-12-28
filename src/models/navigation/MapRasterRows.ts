interface Pixel {height:number|null;moss:number;dug:number;detailed?:boolean;unavailable?:boolean}
interface Bounds {x:number;z:number;width:number;height:number}
/** Three-row halo: each source coordinate is sampled once, never five times per output pixel. */
export async function mapRasterRows(bounds:Bounds,width:number,height:number,sample:(x:number,z:number)=>Pixel,visit:(col:number,row:number,h:number,moss:number,dug:number,detailed:boolean,left:number,right:number,top:number,bottom:number)=>void,yieldControl:()=>Promise<void>,cancelled:()=>boolean,unavailable?:(col:number,row:number)=>void){
  const stride=width+2,dx=bounds.width/width,dz=bounds.height/height;
  const rows=[new Float64Array(stride*4),new Float64Array(stride*4),new Float64Array(stride*4)];
  let reads=0;
  const check=()=>{if(cancelled())throw new DOMException('Map work cancelled','AbortError');};
  const load=(target:Float64Array,row:number)=>{
    check();const z=bounds.z+(row+.5)*dz;
    for(let col=-1;col<=width;col++){
      if((col&63)===0)check();
      const point=sample(bounds.x+(col+.5)*dx,z),i=(col+1)*4;
      target[i]=point.height===null?NaN:point.height;target[i+1]=point.moss;target[i+2]=point.dug;target[i+3]=point.unavailable?2:Number(!!point.detailed);reads++;
    }
  };
  load(rows[0],-1);load(rows[1],0);load(rows[2],1);
  for(let row=0;row<height;row++){
    check();const previous=rows[row%3],current=rows[(row+1)%3],next=rows[(row+2)%3];
    for(let col=0;col<width;col++){
      const i=(col+1)*4,h=current[i];if(!Number.isFinite(h)){if(current[i+3]===2)unavailable?.(col,row);continue;}
      const valid=(n:number)=>Number.isFinite(n)?n:h;
      visit(col,row,h,current[i+1],current[i+2],!!current[i+3],valid(current[i-4]),valid(current[i+4]),valid(previous[i]),valid(next[i]));
    }
    if((row&7)===7)await yieldControl();
    if(row+1<height)load(previous,row+2);
  }
  check();return {sampleReads:reads,scratchBytes:rows.reduce((n,r)=>n+r.byteLength,0)};
}
