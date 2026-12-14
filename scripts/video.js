// Capture only the WebGL surface and the game mix. No microphone or screen access.
export function recordVideo(canvas,audio,done){
  if(!canvas.captureStream||!window.MediaRecorder)throw Error('このブラウザは動画保存に対応していません。');
  const stream=canvas.captureStream(30);
  let release,recorder,failed=false,cancelled=false;
  const chunks=[];
  function cleanup(){
    stream.getTracks().forEach(t=>t.stop());
    release?.();
  }
  try{
    release=audio.attachRecording(stream);
    for(const mimeType of ['video/mp4;codecs=avc1.42E01F,mp4a.40.2','video/webm;codecs=vp8,opus','video/webm']){
      if(!MediaRecorder.isTypeSupported(mimeType))continue;
      try{
        recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:8000000,audioBitsPerSecond:160000});
        recorder.start(1000);
        break;
      }catch{recorder=null;}
    }
    if(!recorder)throw Error('対応する動画形式がありません。');
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
    recorder.onerror=()=>{failed=true;};
    recorder.onstop=()=>{
      cleanup();
      const type=recorder.mimeType.split(';')[0];
      done(cancelled?null:failed||!chunks.length?false:new Blob(chunks,{type}));
    };
    return (cancel=false)=>{
      cancelled=cancel;
      if(recorder.state!=='inactive')recorder.stop();
    };
  }catch(error){cleanup();throw error;}
}
