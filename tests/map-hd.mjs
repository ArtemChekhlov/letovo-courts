import assert from 'node:assert/strict';
import {drawMapDetailTiles,MAP_HD_REGISTRATION} from '../public/map-hd.mjs';
let fail=false;
globalThis.Image=class{naturalWidth=1480;naturalHeight=1062;set src(value){this.url=value;queueMicrotask(()=>fail?this.onerror():this.onload());}};
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({drawImage(){},createLinearGradient:()=>({addColorStop(){}}),fillRect(){}})})};
const calls=[],ctx={drawImage:(...args)=>calls.push(args)};
assert.equal(await drawMapDetailTiles(ctx,'schematic',3328,2352),true);
assert.equal(calls.length,4);
for(const [,x,y,w,h] of calls){assert.ok(x>=0&&y>=0&&w>0&&h>0);assert.ok(x+w<=3328&&y+h<=2352);}
for(const registration of Object.values(MAP_HD_REGISTRATION))assert.equal(registration.tiles.length,4);
fail=true;calls.length=0;
assert.equal(await drawMapDetailTiles(ctx,'satellite',3328,2352),false);
assert.equal(calls.length,0,'an unavailable tile must leave the already displayed base intact');
fail=false;
assert.equal(await drawMapDetailTiles(ctx,'satellite',3328,2352),true,'transient load failures can recover');
console.log('HD maps: complete tile composition, bounded coordinates, safe failure and recovery passed');
