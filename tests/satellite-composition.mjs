import assert from 'node:assert/strict';
import {drawSatelliteCampus, composeSatellite, FOREST_TILE, LARGE_MARKER, SMALL_MARKER, PHOTO_REGISTRATION} from '../public/campus-satellite.mjs';
const calls=[], stack=[];let state={clip:null,transform:null};let pending;
const ctx={save(){stack.push({...state})},restore(){state=stack.pop()},beginPath(){pending=null},rect(...v){pending={kind:'rect',v}},arc(...v){pending={kind:'circle',v}},clip(){state.clip=pending},transform(...v){state.transform=v},drawImage(image,...v){calls.push({image,rect:v,...state})}};
composeSatellite(ctx,{original:'real wide photo',detail:'real close photo',forest:'generated forest',marker:'generated tiny marker'});
assert.equal(calls[0].image,'real wide photo');assert.equal(calls[0].clip,null,'Base photograph must remain unedited');
assert.deepEqual(calls[1].clip,{kind:'rect',v:[262,417,255,171]},'Generated forest may only cover the missing white tile');
assert.equal(calls[2].image,'real close photo');assert.equal(calls[2].clip.kind,'circle');assert.equal(calls[2].clip.v[2],27);
assert.equal(calls[3].image,'generated tiny marker');assert.equal(calls[3].clip.kind,'circle');assert.ok(calls[3].clip.v[2]<4,'AI repair must not alter building shapes outside the tiny marker');
assert.equal(stack.length,0);assert.equal(state.clip,null);
const {a,b,c,d,e,f}=PHOTO_REGISTRATION;
assert.ok(Math.abs(a*964+c*493+e-SMALL_MARKER.x)<.01);assert.ok(Math.abs(b*964+d*493+f-SMALL_MARKER.y)<.01);
assert.ok(Math.hypot(SMALL_MARKER.x-LARGE_MARKER.x,SMALL_MARKER.y-LARGE_MARKER.y)+SMALL_MARKER.radius<LARGE_MARKER.radius);
assert.equal(FOREST_TILE.y+FOREST_TILE.height,588);
console.log('Satellite composition passed: original photo preserved, generated regions clipped, real detail registration and marker containment');

// Prefer the enhanced image, but retain the exact original-photo composition
// when its request fails so the map never depends on a single generated file.
const OriginalImage = globalThis.Image;
let failEnhanced = false;
globalThis.Image = class {
  set src(value) {this.url=value;queueMicrotask(() => value.endsWith('letovo-satellite-upscaled.jpg') && failEnhanced ? this.onerror() : this.onload());}
};
ctx.scale = () => {};
const enhancedCanvas={dataset:{},getContext:()=>ctx};
await drawSatelliteCampus(enhancedCanvas);
assert.equal(enhancedCanvas.dataset.quality,'enhanced');assert.equal(enhancedCanvas.dataset.ready,'true');assert.equal(enhancedCanvas.width,3328);
assert.ok(calls.at(-1).image.url.endsWith('letovo-satellite-upscaled.jpg'));
failEnhanced = true;const fallbackCanvas={dataset:{},getContext:()=>ctx};
await drawSatelliteCampus(fallbackCanvas);
assert.equal(fallbackCanvas.dataset.ready,'true');assert.equal(fallbackCanvas.width,1664);assert.ok(calls.at(-4).image.url.endsWith('letovo-original.png'));
globalThis.Image=OriginalImage;
console.log('Enhanced satellite and exact-photo fallback passed');
