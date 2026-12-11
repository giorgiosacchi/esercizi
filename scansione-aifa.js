(function(){'use strict';
const alphabet='0123456789BCDFGHJKLMNPQRSTUVWXYZ';
function validAic(x){return /^0\d{8}$/.test(x)&&[...x.slice(0,8)].reduce((s,c,i)=>{const n=Number(c)*(i%2+1);return s+(n>9?n-9:n)},0)%10===Number(x[8]);}
function from32(x){if(x.length!==6)return null;let n=0;for(const c of x){const i=alphabet.indexOf(c);if(i<0)return null;n=n*32+i;}const a=String(n).padStart(9,'0');return validAic(a)?a:null;}
function normalize(raw,format='manual'){
 const x=String(raw).trim().toUpperCase();
 if(format==='code39')return from32(x.replace(/^\*|\*$/g,'').replace(/^A/,'')); 
 if(format==='data_matrix'){
   const gs=x.replace(/^\]D[12]/,'').replace(/<GS>/g,'\x1d').replace(/^\x1d/,'');
   const shown=gs.match(/^(?:\(\d{2,3}\)[^()]*)*?\(716\)\s*(0\d{8})(?=\s*(?:\(|$))/);
   if(shown&&validAic(shown[1]))return shown[1];
   for(let p=0;p<gs.length;){
     if(gs[p]==='\x1d'){p++;continue;}
     if(gs.startsWith('716',p)){
       const a=gs.slice(p+3,p+12);
       if(validAic(a)&&(p+12===gs.length||gs[p+12]==='\x1d'))return a;
       break;
     }
     if(/^01\d{14}/.test(gs.slice(p))){p+=16;continue;}
     if(/^17\d{6}/.test(gs.slice(p))){p+=8;continue;}
     if(/^(10|21)/.test(gs.slice(p))){
       const end=gs.indexOf('\x1d',p+2);
       if(end<0||end>p+22||end===p+2)break;
       p=end+1;continue;
     }
     break;
   }
   // In the Italian legacy label, 10 serial digits are followed by 6 base-32 symbols.
   const old=gs.match(/^\d{10}(?:A)?([0-9BCDFGHJKLMNPQRSTUVWXYZ]{6})$/);
   if(old)return from32(old[1]);
   return null;
 }
 if(format!=='manual')return null;
 const n=x.replace(/^AIC\s*[:.]?\s*/,'').replace(/^A(?=\s*0)/,'').replace(/\s/g,'');
 return validAic(n)?n:null;
}
let reader;
const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
async function decode(src,w,h,max=1100){
 const z=await engine();
 if(!reader){reader=new z.MultiFormatReader();reader.setHints(new Map([[z.DecodeHintType.POSSIBLE_FORMATS,[z.BarcodeFormat.CODE_39,z.BarcodeFormat.DATA_MATRIX]],[z.DecodeHintType.TRY_HARDER,true]]));}
 const k=Math.min(1,max/Math.max(w,h));canvas.width=Math.max(1,Math.round(w*k));canvas.height=Math.max(1,Math.round(h*k));ctx.fillStyle="#fff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(src,0,0,canvas.width,canvas.height);
 for(const angle of [0,90]){
   if(angle){const tmp=document.createElement('canvas');tmp.width=canvas.width;tmp.height=canvas.height;tmp.getContext('2d').drawImage(canvas,0,0);canvas.width=tmp.height;canvas.height=tmp.width;ctx.translate(canvas.width,0);ctx.rotate(Math.PI/2);ctx.drawImage(tmp,0,0);ctx.setTransform(1,0,0,1,0,0);}
   const source=new z.HTMLCanvasElementLuminanceSource(canvas);
   for(const s of [source,source.invert()]){
     try{const r=reader.decodeWithState(new z.BinaryBitmap(new z.HybridBinarizer(s)));
       const code=normalize(r.getText(),r.getBarcodeFormat()===z.BarcodeFormat.CODE_39?'code39':'data_matrix');if(code)return code;
     }catch(e){if(!(e instanceof z.ReaderException)&&!(e instanceof z.NotFoundException)&&!(e instanceof z.FormatException)&&!(e instanceof z.ChecksumException))throw e;}
   }
 }
 return null;
}
let enginePromise=null, stream=null, timer=0, generation=0, lookup=null;
const panel=by('camera'), video=by('scan-video'), input=by('code-input');
const pStatus=(text,error=false)=>message('camera-status',text,error);
function engine(){
 if(window.ZXing)return Promise.resolve(window.ZXing);
 if(!enginePromise)enginePromise=new Promise((resolve,reject)=>{
  const js=document.createElement('script');
  js.src='/farmaci/zxing-0.21.3.min.js';
  js.integrity='sha384-BFIezh2bg0RoAccUAkVLZ11hBrG2jvPEH9deZ+E6hc43UIYAdVg4dx7PnJ8vTr2O';
  js.onload=()=>window.ZXing?resolve(window.ZXing):reject(Error('Decoder mancante'));
  js.onerror=()=>{js.remove();reject(Error('Decoder non caricato'));};document.head.append(js);
 }).catch(e=>{enginePromise=null;throw e;});
 return enginePromise;
}
function stopCamera(){
 clearTimeout(timer);stream?.getTracks().forEach(x=>x.stop());stream=null;
 video.srcObject=null;video.hidden=true;
}
function reset(){
 ++generation;lookup?.abort();lookup=null;stopCamera();by('code-send').disabled=false;
}
async function fromCode(code){
 reset();const n=generation;const ctrl=new AbortController();lookup=ctrl;
 input.value=code;by('code-send').disabled=true;
 pStatus('Verifico la confezione AIC '+code+' su AIFA…');
 try{
  const params=new URLSearchParams({query:code,page:'0',size:'20',lang:'it'});
  const data=await request('formadosaggio/ricerca?'+params,ctrl.signal);
  if(n!==generation||!panel.open)return;
  const exact=(Array.isArray(data.content)?data.content:[]).filter(item=>/^\d+$/.test(String(item.id??''))&&packMatching(item,code));
  const distinct=[...new Map(exact.map(item=>[String(item.id),item])).values()];
  if(distinct.length!==1){pStatus(distinct.length?'Il codice corrisponde a più schede AIFA: cerca per nome e controlla la confezione.':'Confezione AIC '+code+' non trovata su AIFA. Controlla le 9 cifre o cerca per nome.',true);return;}
  panel.close();openLeaflet(distinct[0],code);
 }catch(e){if(n===generation&&panel.open)pStatus(errText(e),true);}
 finally{if(n===generation)by('code-send').disabled=false;}
}
async function startCamera(){
 reset();const n=generation;
 input.value='';panel.showModal();
 if(!navigator.mediaDevices?.getUserMedia){pStatus('Fotocamera non disponibile in questo browser. Puoi digitare le 9 cifre del codice AIC.',true);return;}
 pStatus('Consenti l’accesso alla fotocamera, se richiesto.');
 try{
  const s=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},audio:false});
  if(n!==generation||!panel.open){s.getTracks().forEach(t=>t.stop());return;}
  stream=s;video.hidden=false;video.srcObject=s;
  await video.play();await engine();
  if(n!==generation||!panel.open)return;
  pStatus('Inquadra da vicino il codice AIC e tienilo fermo.');
  const tick=async()=>{
   if(n!==generation||!panel.open)return;
   try{
    const code=video.videoWidth?await decode(video,video.videoWidth,video.videoHeight):null;
    if(n!==generation||!panel.open)return;
    if(code){fromCode(code);return;}
    timer=setTimeout(tick,230);
   }catch{if(n===generation&&panel.open){reset();pStatus('Lettura interrotta. Digita il codice AIC oppure riapri la fotocamera.',true);}}
  };tick();
 }catch(e){if(n===generation&&panel.open){reset();pStatus(e.name==='NotAllowedError'?'Accesso alla fotocamera non consentito. Abilitalo nel browser o digita le 9 cifre del codice AIC.':'Fotocamera o lettore non disponibili. Puoi digitare le 9 cifre del codice AIC.',true);}}
}
by('camera-open').onclick=startCamera;
panel.addEventListener('close',()=>{if(!panel.open)reset();});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&panel.open&&stream){reset();pStatus('Fotocamera chiusa. Digita l’AIC o riapri la fotocamera.');}});
window.addEventListener('pagehide',reset);
by('code-form').onsubmit=e=>{
 e.preventDefault();const code=normalize(input.value);
 if(!code){pStatus('Controlla le 9 cifre riportate accanto ad «AIC».',true);return;}
 fromCode(code);
};
})();
