import * as T from 'three';

export const lamps={head:1,passing:2,brake:4,fog:8};

export function createDrivingView(world){
  const pair=(color,distance,angle,penumbra,decay)=>[-1,1].map(side=>{
    const spot=new T.SpotLight(color,0,distance,angle,penumbra,decay);
    world.add(spot,spot.target);
    return {spot,side};
  });
  const headlights=pair(0xe4efff,185,.245,.65,1.58);
  const fogLights=pair(0xe6f7ff,124,.43,.73,1.45);
  const position=(spot,car,x,height,drop,spread)=>{
    spot.position.set(x,height,car.length*.5).applyQuaternion(car.root.quaternion).add(car.root.position);
    spot.target.position.set(x+spread,height-drop,car.length*.5+26).applyQuaternion(car.root.quaternion).add(car.root.position);
  };
  function illuminate(car,flags){
    const passing=Boolean(flags&lamps.passing);
    for(const {spot,side} of headlights){
      spot.intensity=passing?2950:flags&lamps.head?1550:0;
      spot.distance=passing?290:205;
      if(spot.intensity)position(spot,car,side*car.width*.35,Math.min(.72,car.height*.56),passing?.32:.84,side*1.1);
    }
    for(const {spot,side} of fogLights){
      spot.intensity=flags&lamps.fog?2900:0;
      if(spot.intensity){
        spot.color.set(car.fogColor);
        position(spot,car,side*car.width*.32,.31,1.05,side*2.25);
      }
    }
  }

  const rearCamera=new T.PerspectiveCamera(43,384/104,.13,300);
  const target=new T.WebGLRenderTarget(384,104,{depthBuffer:true});
  const mirrorScene=new T.Scene(),mirrorCamera=new T.OrthographicCamera(-1,1,1,-1,.1,4);
  mirrorCamera.position.z=1;
  target.texture.repeat.x=-1;target.texture.offset.x=1;
  mirrorScene.add(new T.Mesh(new T.PlaneGeometry(2,2),new T.MeshBasicMaterial({map:target.texture,toneMapped:false,depthTest:false})));
  const back=new T.Vector3();
  let nextFrame=0;
  function mirror(renderer,car,rect,now){
    if(now>=nextFrame){
      nextFrame=now+1000/15;
      back.set(0,0,1).applyQuaternion(car.root.quaternion);
      rearCamera.position.copy(car.root.position).addScaledVector(back,-car.length*.55);
      rearCamera.position.y+=Math.max(1.05,car.height*.93);
      rearCamera.lookAt(rearCamera.position.x-back.x*40,rearCamera.position.y-.5,rearCamera.position.z-back.z*40);
      renderer.setRenderTarget(target);
      renderer.render(world,rearCamera);
      renderer.setRenderTarget(null);
    }
    const {x,y,width,height}=rect;
    renderer.setScissor(x,y,width,height);
    renderer.setViewport(x,y,width,height);
    renderer.setScissorTest(true);
    renderer.render(mirrorScene,mirrorCamera);
    renderer.setScissorTest(false);
  }
  return {illuminate,mirror};
}
