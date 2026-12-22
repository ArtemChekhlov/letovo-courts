import assert from 'node:assert/strict';
import { pinOffsets } from '../public/campus.mjs';
import { syncTelegramMapGestures } from '../public/telegram-gestures.mjs';
import {
  MAP_MAX_WIDTH,
  mountMapGestures,
  clampMapWidth,
  distance,
  midpoint,
  pinchFrame,
  zoomAround,
} from '../public/map-gestures.mjs';

const close = (actual, expected, message) => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: ${actual} !== ${expected}`);
};

// Panning toward either edge while zoomed in should never lengthen a leader.
for (const [viewport, minimum] of [[296, 535], [366, 754], [406, 1050]]) {
  const initial = pinOffsets(minimum, viewport, minimum);
  for (let width = minimum; width <= minimum + 700; width += 20) {
    for (const [id, { dx, dy }] of Object.entries(pinOffsets(width, viewport, minimum))) {
      assert.ok(Math.hypot(dx, dy) <= Math.hypot(initial[id].dx, initial[id].dy) + .01);
    }
  }
}

// Width limits: never smaller than the viewport, never wider than 1600.
assert.equal(clampMapWidth(120, 360), 360);
assert.equal(clampMapWidth(4000, 360), MAP_MAX_WIDTH);
assert.equal(clampMapWidth(860, 360), 860);
assert.equal(clampMapWidth(Number.NaN, 360), 360);
assert.equal(clampMapWidth(900, 360, 700), 700);

// Zooming around the viewport center preserves that normalized map point.
{
  const frame = zoomAround({
    oldWidth: 800,
    oldHeight: 420,
    newWidth: 1200,
    scrollLeft: 100,
    scrollTop: 50,
    anchorX: 200,
    anchorY: 100,
  });
  close(frame.left, 250, 'center anchor x');
  close(frame.top, 125, 'center anchor y');
  close(frame.height, 630, 'scaled map height');
  close((100 + 200) / 800, (frame.left + 200) / 1200, 'x map point is stable');
  close((50 + 100) / 420, (frame.top + 100) / 630, 'y map point is stable');
}

// A pinch that zooms and moves its midpoint keeps the original map point
// underneath the new midpoint.
{
  const frame = pinchFrame({
    startWidth: 800,
    startHeight: 420,
    startScrollLeft: 100,
    startScrollTop: 50,
    startMidX: 200,
    startMidY: 100,
    currentMidX: 250,
    currentMidY: 150,
    startDistance: 100,
    currentDistance: 200,
    viewportWidth: 320,
  });
  close(frame.width, 1600, 'pinch width');
  close(frame.left, 350, 'pinch anchor left');
  close(frame.top, 150, 'pinch anchor top');
  close((100 + 200) / 800, (frame.left + 250) / 1600, 'pinch x anchor');
  close((50 + 100) / 420, (frame.top + 150) / 840, 'pinch y anchor');
}

// Pinch limits still use the correct start-of-gesture anchor when clamped.
{
  const frame = pinchFrame({
    startWidth: 1500,
    startHeight: 787.5,
    startScrollLeft: 120,
    startScrollTop: 80,
    startMidX: 300,
    startMidY: 200,
    currentMidX: 310,
    currentMidY: 210,
    startDistance: 80,
    currentDistance: 160,
    viewportWidth: 400,
  });
  close(frame.width, MAP_MAX_WIDTH, 'pinch clamps to max');
  close((120 + 300) / 1500, (frame.left + 310) / 1600, 'clamped max x anchor');

  const shrunk = pinchFrame({
    startWidth: 800,
    startHeight: 420,
    startScrollLeft: 100,
    startScrollTop: 50,
    startMidX: 200,
    startMidY: 100,
    currentMidX: 200,
    currentMidY: 100,
    startDistance: 100,
    currentDistance: 1,
    viewportWidth: 400,
  });
  close(shrunk.width, 400, 'pinch clamps to viewport width');
}

// Helpers used by the pointer tracker.
assert.deepEqual(midpoint({ x: -10, y: 20 }, { x: 30, y: 60 }), { x: 10, y: 40 });
assert.equal(distance({ x: 0, y: 0 }, { x: 3, y: 4 }), 5);
assert.deepEqual(
  pinchFrame({
    startWidth: 800,
    startHeight: 420,
    startMidX: 10,
    startMidY: 10,
    currentMidX: 10,
    currentMidY: 10,
    startDistance: 0,
    currentDistance: 10,
    viewportWidth: 320,
  }),
  { width: 800, height: 420, left: 0, top: 0 },
);

console.log('map-gestures: ok');

// Exercise real event handlers with a minimal scrolling viewport, including taps
// on court buttons and switching from a pinch back to a single-finger pan.
{
 const telegram={isVerticalSwipesEnabled:true,isVersionAtLeast:version=>version==='7.7',
  disableVerticalSwipes(){this.isVerticalSwipesEnabled=false},enableVerticalSwipes(){this.isVerticalSwipesEnabled=true}};
 assert.equal(syncTelegramMapGestures(telegram,true),true);
 const listeners=new Map(), classes=new Set();let mapWidth=800;
 const map={get offsetWidth(){return mapWidth},get offsetHeight(){return mapWidth*420/800}};
 const viewport={clientWidth:320,scrollLeft:100,scrollTop:50,classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},
  addEventListener(type,fn){listeners.set(type,fn)},getBoundingClientRect:()=>({left:0,top:0}),setPointerCapture(){},
  scrollTo({left,top}){this.scrollLeft=Math.max(0,left);this.scrollTop=Math.max(0,top)}};
 const button={closest:()=>true};
 function emit(type,data={}){const e={type,target:viewport,pointerType:'touch',pointerId:1,clientX:100,clientY:100,button:0,detail:1,
  defaultPrevented:false,preventDefault(){this.defaultPrevented=true},stopImmediatePropagation(){this.stopped=true},...data};listeners.get(type)(e);return e;}
 mountMapGestures(viewport,{map,setWidth:w=>{mapWidth=w}});
 emit('pointerdown',{target:button});emit('pointerup',{target:button});assert.equal(emit('click',{target:button}).defaultPrevented,false,'Simple court tap stays clickable');
 emit('pointerdown',{target:button});emit('pointerdown',{pointerId:2,clientX:200});
 emit('pointermove',{pointerId:2,clientX:300});assert.equal(mapWidth,1600);assert.equal(viewport.scrollLeft,300);assert.equal(viewport.scrollTop,200);
 emit('pointerup',{pointerId:2,clientX:300});
 emit('pointermove',{clientX:80,clientY:80});assert.equal(viewport.scrollLeft,320);assert.equal(viewport.scrollTop,220,'Remaining finger continues panning');
 emit('pointercancel');assert.ok(!classes.has('is-dragging'));
 assert.equal(telegram.isVerticalSwipesEnabled,false,'Telegram collapse gesture stays disabled after the pinch ends');
 assert.equal(emit('click').defaultPrevented,true,'No phantom court activation after pinch');
 assert.equal(emit('click',{detail:0}).defaultPrevented,false,'Keyboard activation stays enabled');
 emit('pointerdown',{target:button});emit('pointerup',{target:button});assert.equal(emit('click',{target:button}).defaultPrevented,false,'Next deliberate tap works immediately');
 emit('pointerdown');emit('pointermove',{clientX:50,clientY:70});assert.equal(telegram.isVerticalSwipesEnabled,false);emit('pointerup');
 syncTelegramMapGestures(telegram,false);assert.equal(telegram.isVerticalSwipesEnabled,true,'Native swipes restored off the map');
 syncTelegramMapGestures(telegram,true);assert.equal(telegram.isVerticalSwipesEnabled,false,'Returning to the map disables native swipes again');
 emit('wheel',{ctrlKey:true,deltaY:1000,clientX:100,clientY:100});assert.equal(mapWidth,320,'Trackpad pinch clamps to overview');
 // Expanded-world mode keeps campus size at half the world and preserves pan room.
 mountMapGestures(viewport,{map,setWidth:w=>{mapWidth=w},minWidthScale:2,maxWidth:3200});
 emit('wheel',{ctrlKey:true,deltaY:1000,clientX:100,clientY:100});assert.equal(mapWidth,640,'Campus fits viewport while world retains 50% margins');
 emit('wheel',{ctrlKey:true,deltaY:-1000,clientX:100,clientY:100});assert.equal(mapWidth,3200,'Expanded world preserves the original campus zoom range');

}

assert.equal(syncTelegramMapGestures(null,true),false);
assert.equal(syncTelegramMapGestures({},true),false);
assert.equal(syncTelegramMapGestures({isVersionAtLeast:()=>false,disableVerticalSwipes(){throw new Error('unsupported')}},true),false);
