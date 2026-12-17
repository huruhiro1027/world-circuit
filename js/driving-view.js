import * as T from 'three';

export const lamps={head:1,passing:2,brake:4,fog:8};

export function createDrivingView(world){
  const low=new T.SpotLight(0xe4efff,0,170,.31,.61,1.65);
  const fog=new T.SpotLight(0xe6f7ff,0,118,.52,.66,1.45);
  world.add(low,low.target,fog,fog.target);
  const position=(spot,car,height,angle)=>{
    spot.position.set(0,height,car.length*.48).applyQuaternion(car.root.quaternion).add(car.root.position);
    spot.target.position.set(0,height-angle,car.length*.48+24).applyQuaternion(car.root.quaternion).add(car.root.position);
  };
  function illuminate(car,flags){
    const passing=Boolean(flags&lamps.passing);
    low.intensity=passing?2500:flags&lamps.head?1300:0;
    low.distance=passing?245:170;
    fog.intensity=flags&lamps.fog?3150:0;
    if(low.intensity)position(low,car,Math.min(.72,car.height*.56),passing?.33:.84);
    if(fog.intensity)position(fog,car,.31,1.1);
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
