// Generate a display-only LOD from the bundled Vantage. Keep the original
// player asset untouched and share positions across UV seams.
import {readFile,writeFile} from 'node:fs/promises';
export async function buildGhost(dir){
  const src=JSON.parse(await readFile(new URL('vantage-safety-car.gltf',dir),'utf8'));
  const buffers=await Promise.all(src.buffers.slice(0,3).map(b=>readFile(new URL(b.uri,dir))));
  function view(i,Ctor,n){
    const a=src.accessors[i],v=src.bufferViews[a.bufferView],b=buffers[v.buffer];
    return new Ctor(b.buffer,b.byteOffset+(v.byteOffset||0)+(a.byteOffset||0),a.count*n);
  }
  const pos=view(0,Float32Array,3),uv=view(2,Float32Array,2),faces=view(3,Uint32Array,1);
  const grid=new Map(),ids=new Uint32Array(pos.length/3),centers=[];
  for(let i=0;i<ids.length;i++){
    const x=pos[i*3],y=pos[i*3+1],z=pos[i*3+2];
    const key=Math.round(x*106)+512*(Math.round(y*106)+512*Math.round(z*106));
    let id=grid.get(key);
    if(id===undefined){id=centers.length;grid.set(key,id);centers.push({x:0,y:0,z:0,n:0,variants:[]});}
    ids[i]=id;
    const c=centers[id];c.x+=x;c.y+=y;c.z+=z;c.n++;
  }
  const points=[],tex=[],indices=[];
  function corner(i){
    const c=centers[ids[i]],u=uv[i*2],v=uv[i*2+1];
    for(const k of c.variants)if(Math.abs(tex[2*k]-u)<.009&&Math.abs(tex[2*k+1]-v)<.009)return k;
    const k=points.length/3;
    points.push(c.x/c.n,c.y/c.n,c.z/c.n);tex.push(u,v);c.variants.push(k);
    return k;
  }
  for(let i=0;i<faces.length;i+=3){
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    if(ids[a]!==ids[b]&&ids[b]!==ids[c]&&ids[c]!==ids[a])indices.push(corner(a),corner(b),corner(c));
  }
  const arrays=[new Float32Array(points),new Float32Array(tex),new Uint32Array(indices)];
  const jpg=src.bufferViews[src.images[1].bufferView];
  const parts=[...arrays.map(a=>Buffer.from(a.buffer)),buffers[jpg.buffer].subarray(jpg.byteOffset,jpg.byteOffset+jpg.byteLength)];
  const bin=Buffer.concat(parts);
  let offset=0;
  const views=parts.map(part=>{const byteOffset=offset;offset+=part.length;return {buffer:0,byteOffset,byteLength:part.length};});
  const gltf={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    buffers:[{uri:'ghost-vantage.bin',byteLength:bin.length}],bufferViews:views,
    accessors:[{...src.accessors[0],bufferView:0,count:points.length/3},{...src.accessors[2],bufferView:1,count:tex.length/2},
      {bufferView:2,componentType:5125,type:'SCALAR',count:indices.length}],
    images:[{bufferView:3,mimeType:'image/jpeg'}],textures:[{source:0}],
    extensionsUsed:['KHR_materials_unlit'],
    materials:[{extensions:{KHR_materials_unlit:{}},pbrMetallicRoughness:{baseColorTexture:{index:0}}}],
    meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1},indices:2,material:0}]}]};
  await writeFile(new URL('ghost-vantage.bin',dir),bin);
  await writeFile(new URL('ghost-vantage.gltf',dir),JSON.stringify(gltf));
  console.log('Ghost triangles',indices.length/3);
}
