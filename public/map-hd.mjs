// Each independently restored tile covers about one quarter of the map at
// roughly twice the base pixel density. Coordinates are in the base images.
export const MAP_HD_REGISTRATION = {
  schematic:{width:1493,height:1054,tiles:[[1,1,777,558],[714,1,778,558],[1,495,777,558],[714,495,778,558]]},
  satellite:{width:1491,height:1055,tiles:[[1,1,776,558],[713,1,777,558],[1,495,776,559],[713,495,777,559]]},
};
const tileCache=new Map();
const quadrants=['nw','ne','sw','se'];
export function mapImageUrl(file) {
  if (globalThis.document?.documentElement?.hasAttribute('data-offline-demo')) {
    // A standalone demo carries the HD tiles and both base maps in the file.
    return document.getElementById('asset-' + file).textContent;
  }
  return new URL('./maps/' + file, import.meta.url).href;
}
function loadTiles(style){
  if(!tileCache.has(style))tileCache.set(style,Promise.all(quadrants.map(q=>new Promise((resolve,reject)=>{
    const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('HD tile unavailable'));
    image.src=mapImageUrl(`letovo-${style}-hd-${q}.jpg`);
  }))));
  return tileCache.get(style);
}
export async function drawMapDetailTiles(ctx,style,width,height){
  if(typeof document==='undefined')return false;
  try{
    const images=await loadTiles(style), registration=MAP_HD_REGISTRATION[style];
    // One reusable small canvas bounds temporary GPU/memory use on phones.
    const layer=document.createElement('canvas');
    for(let i=0;i<images.length;i++){
      const image=images[i], [x,y,w,h]=registration.tiles[i];
      layer.width=image.naturalWidth;layer.height=image.naturalHeight;
      const paint=layer.getContext('2d');if(!paint)return false;
      paint.drawImage(image,0,0);
      // Feather overlaps to avoid hard tile seams; the complete base map is
      // already visible beneath them and remains usable if any tile fails.
      paint.globalCompositeOperation='destination-in';
      for(const [x0,y0,x1,y1,rect] of [
        [0,0,layer.width,0,[0,0,layer.width,layer.height]],
        [0,0,0,layer.height,[0,0,layer.width,layer.height]],
      ]){
        const gradient=paint.createLinearGradient(x0,y0,x1,y1);
        gradient.addColorStop(0,'transparent');gradient.addColorStop(.035,'black');gradient.addColorStop(.965,'black');gradient.addColorStop(1,'transparent');
        paint.fillStyle=gradient;paint.fillRect(...rect);
      }
      ctx.drawImage(layer,x/registration.width*width,y/registration.height*height,w/registration.width*width,h/registration.height*height);
    }
    layer.width=layer.height=1;
    tileCache.delete(style); // Let decoded tile images be collected after compositing.
    return true;
  }catch{tileCache.delete(style);return false;}
}
