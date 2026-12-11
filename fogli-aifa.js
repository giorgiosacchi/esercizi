'use strict';
const API='https://api.aifa.gov.it/aifa-bdf-eif-be/1.0.0/';
const PORTAL='https://medicinali.aifa.gov.it/it/#/';
const PDF_LIB='https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/';
const by=id=>document.getElementById(id);
const app={search:null,leaflet:null,query:'',page:-1,pages:0,seen:new Set(),blob:null,pdf:null,observer:null,loading:null};
const size=20;
const detailsUrl=id=>PORTAL+'dettaglio/'+encodeURIComponent(id);
const searchUrl=q=>PORTAL+'risultati?query='+encodeURIComponent(q)+'&page=0';
function elm(tag,label,cls){const node=document.createElement(tag);if(label)node.textContent=label;if(cls)node.className=cls;return node;}
function message(id,text,error=false,href=''){
 const e=by(id);e.replaceChildren(document.createTextNode(text));e.classList.toggle('error',error);
 if(href){const a=elm('a','Consulta AIFA');a.href=href;a.target='_blank';a.rel='noopener noreferrer';e.append(' ',a);}
}
async function request(path,signal,file=false){
 const controller=new AbortController();
 const cancel=()=>controller.abort();
 if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
 const timer=setTimeout(cancel,file?45000:24000);
 try{
  const response=await fetch(API+path,{signal:controller.signal,credentials:'omit',cache:'no-store',headers:{Accept:file?'application/pdf':'application/json'},referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error(file&&response.status===404?'AIFA non ha restituito un foglio illustrativo per questa voce.':'Il servizio AIFA non è disponibile ('+response.status+').');
  if(file){
   const b=new Uint8Array(await response.arrayBuffer());
   if(!new TextDecoder().decode(b.slice(0,1024)).includes('%PDF-'))throw Error('AIFA non ha restituito un PDF valido per questa voce.');
   return b;
  }
  const json=await response.json();
  if(json.status&&Number(json.status)!==200||!json.data)throw Error('AIFA non ha restituito i dati richiesti.');
  return json.data;
 }finally{clearTimeout(timer);signal.removeEventListener('abort',cancel)}
}
function errText(e){
 if(e.name==='AbortError'||e.name==='TimeoutError')return 'AIFA sta impiegando troppo tempo. Riprova.';
 if(e instanceof TypeError||e instanceof SyntaxError)return 'Non riesco a leggere la risposta di AIFA. Controlla la connessione o apri il portale ufficiale.';
 return e.message;
}
function addCard(item){
 const name=item.medicinale?.denominazioneMedicinale||'Medicinale';
 const dose=item.descrizioneFormaDosaggio||item.formaFarmaceutica||'Formulazione';
 const active=Array.isArray(item.principiAttiviIt)?item.principiAttiviIt.join(', '):'';
 const article=elm('article'), description=elm('div');
 description.append(elm('h3',name),elm('p',dose,'meta'));
 if(active)description.append(elm('p','Principio attivo: '+active,'meta'));
 if(item.revocato===true||item.sospeso===true)description.append(elm('p',item.revocato===true?'Revocato':'Sospeso','error meta'));
 const open=elm('button','Foglio illustrativo','primary');
 open.type='button';open.setAttribute('aria-label','Foglio illustrativo: '+name+' '+dose);
 open.onclick=()=>openLeaflet(item);
 article.append(description,open);by('cards').append(article);
}
async function search(more=false){
 const query=more?app.query:by('query').value.trim();
 if(query.length<2){by('query').setCustomValidity('Scrivi almeno due caratteri.');by('query').reportValidity();return;}
 by('query').setCustomValidity('');
 app.search?.abort();const ctrl=new AbortController();app.search=ctrl;
 const page=more?app.page+1:0;
 if(!more){app.query=query;app.seen.clear();app.page=-1;app.pages=0;by('cards').replaceChildren();by('results').hidden=true;}
 by('search-btn').disabled=true;by('more').disabled=true;
 message('status',more?'Carico altri risultati…':'Ricerca nella banca dati AIFA…');
 try{
  const params=new URLSearchParams({query,page:String(page),size:String(size),lang:'it'});
  const data=await request('formadosaggio/ricerca?'+params,ctrl.signal);
  if(app.search!==ctrl)return;
  if(!Array.isArray(data.content))throw Error('I risultati AIFA non sono leggibili.');
  for(const item of data.content){
   const id=String(item.id??'');if(!/^\d+$/.test(id)||app.seen.has(id))continue;
   app.seen.add(id);addCard(item);
  }
  app.page=page;app.pages=Number(data.totalPages)||0;
  const total=Number(data.totalElements)||app.seen.size;
  by('results').hidden=app.seen.size===0;by('more').hidden=page+1>=app.pages;
  by('count').textContent=total===1?'1 formulazione trovata':total+' formulazioni trovate'+(total>app.seen.size?' · '+app.seen.size+' mostrate':'');
  if(!app.seen.size)message('status','Nessun medicinale trovato per «'+query+'».',false,searchUrl(query));else message('status','');
 }catch(e){if(app.search===ctrl)message('status',errText(e),true,searchUrl(query));}
 finally{if(app.search===ctrl){by('search-btn').disabled=false;by('more').disabled=false;}}
}
function leafletPath(item){
 const parallel=item.tipoAutorizzazione==='P', med=item.medicinale||{};
 const sis=parallel?item.sisImportazioneParallela:med.codiceSis;
 const aic=parallel?item.aic6ImportazioneParallela:med.aic6;
 if(!/^\d+$/.test(String(sis))||!/^\d+$/.test(String(aic)))throw Error('Riferimento al foglio illustrativo non disponibile. Apri la scheda AIFA.');
 return 'organizzazione/'+sis+'/farmaci/'+aic+'/stampati?ts=FI';
}
function resetPdf(){
 app.observer?.disconnect();app.observer=null;
 if(app.loading){app.loading.destroy().catch(()=>{});app.loading=null;}
 app.pdf=null;
 if(app.blob){URL.revokeObjectURL(app.blob);app.blob=null;}
 by('viewer').replaceChildren();
 for(const id of ['save','open']){by(id).hidden=true;by(id).removeAttribute('href');}
}
let renderer;
async function getRenderer(){
 if(!renderer)renderer=import(PDF_LIB+'pdf.min.mjs').then(mod=>{mod.GlobalWorkerOptions.workerSrc=PDF_LIB+'pdf.worker.min.mjs';return mod;}).catch(e=>{renderer=null;throw e;});
 return renderer;
}
async function displayPdf(bytes,ctrl){
 let timer;
 const lib=await Promise.race([getRenderer(),new Promise((_,no)=>{timer=setTimeout(()=>no(Error('Anteprima non disponibile')),12000);})]).finally(()=>clearTimeout(timer));
 if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
 const task=lib.getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,useWasm:false});
 app.loading=task;
 const pdf=await task.promise;
 if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
 app.pdf=pdf;
 const first=await pdf.getPage(1);
 if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
 const view=first.getViewport({scale:1}), width=Math.min(780,by('viewer').clientWidth||660);
 const make=number=>{
  const wrap=elm('div','', 'pdfpage');wrap.dataset.number=number;
  wrap.style.minHeight=Math.round(width*view.height/view.width)+'px';wrap.append(elm('span','Pagina '+number+' di '+pdf.numPages));
  return wrap;
 };
 const render=async box=>{
  if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
  const n=Number(box.dataset.number);
  try{
   const page= n===1?first:await pdf.getPage(n);if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
   const vw=page.getViewport({scale:1});
   const viewport=page.getViewport({scale:Math.min(devicePixelRatio||1,2)*Math.max(180,box.clientWidth-8)/vw.width});
   const canvas=elm('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
   canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Pagina '+n+' del foglio illustrativo');
   await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
   if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
   box.prepend(canvas);box.style.minHeight='';
  }catch{if(app.leaflet===ctrl&&!ctrl.signal.aborted){box.style.minHeight='';box.append(elm('p','Anteprima non disponibile: usa «Apri PDF».'));}}
 };
 by('viewer').replaceChildren(...Array.from({length:pdf.numPages},(_,i)=>make(i+1)));
 app.observer=new IntersectionObserver(entries=>{
   for(const e of entries)if(e.isIntersecting){app.observer?.unobserve(e.target);render(e.target);}
 },{root:by('reader'),rootMargin:'180px'});
 for(const el of by('viewer').children)app.observer.observe(el);
 message('pdf-status',pdf.numPages+' '+(pdf.numPages===1?'pagina':'pagine')+' · PDF originale AIFA');
}
function packMatching(item,aic){return (item.confezioni||[]).find(p=>/^\d{1,9}$/.test(String(p.aic??''))&&String(p.aic).padStart(9,'0')===aic);}
async function openLeaflet(item, aic=null){
 app.leaflet?.abort();resetPdf();
 const ctrl=new AbortController();app.leaflet=ctrl;
 by('pdf-title').textContent=item.medicinale?.denominazioneMedicinale||'Foglio illustrativo';
 by('dose').textContent=item.descrizioneFormaDosaggio||item.formaFarmaceutica||'';
 by('official').href=detailsUrl(item.id);
 by('reader-note').textContent='Il PDF può includere più dosaggi o confezioni: verifica quello riportato sulla scatola.';
 if(!by('reader').open)by('reader').showModal();by('reader').scrollTop=0;
 message('pdf-status','Carico il documento originale da AIFA…');
 try{
  const detail=await request('formadosaggio/'+encodeURIComponent(item.id)+'?lang=it',ctrl.signal);
  if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
  if(aic){
   const pack=packMatching(detail,aic);
   if(!pack)throw Error('La scheda AIFA non conferma questa confezione. Nessun PDF aperto.');
   by('dose').textContent=(pack.denominazionePackage||detail.descrizioneFormaDosaggio||'Confezione')+' · AIC '+aic;
  }
  if(detail.flagFI===false)throw Error('AIFA non indica un foglio illustrativo disponibile per questa voce.');
  if(detail.tipoAutorizzazione==='P')by('reader-note').textContent='Importazione parallela: AIFA rimanda al foglio del medicinale di riferimento. Controlla anche il foglio nella confezione.';
  const bytes=await request(leafletPath(detail),ctrl.signal,true);
  if(app.leaflet!==ctrl||ctrl.signal.aborted)return;
  app.blob=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
  const name=String(detail.medicinale?.denominazioneMedicinale||item.medicinale?.denominazioneMedicinale||'AIFA').trim().replace(/[^\p{L}\p{N}-]+/gu,'_').slice(0,75);
  const drugAic=new URL(API+leafletPath(detail)).pathname.split('/').at(-2);
  by('save').download='Foglio_illustrativo_'+name+'_'+drugAic+'.pdf';
  for(const id of ['save','open']){by(id).href=app.blob;by(id).hidden=false;}
  message('pdf-status','PDF originale AIFA pronto. Apro l’anteprima…');
  try{await displayPdf(bytes,ctrl);}catch{if(app.leaflet===ctrl&&!ctrl.signal.aborted)message('pdf-status','Il PDF è pronto. Per leggerlo usa «Apri PDF»; per conservarlo usa «Salva PDF».');}
 }catch(e){if(app.leaflet===ctrl&&!ctrl.signal.aborted)message('pdf-status',errText(e),true);}
}
by('search').onsubmit=e=>{e.preventDefault();search();};
by('query').oninput=()=>by('query').setCustomValidity('');
by('more').onclick=()=>search(true);
by('reader').addEventListener('close',()=>{app.leaflet?.abort();app.leaflet=null;resetPdf();});
function theme(dark){document.documentElement.dataset.theme=dark?'dark':'light';by('theme').textContent=dark?'Tema chiaro':'Tema scuro';}
let pref;try{pref=localStorage.getItem('esercizi-aifa-theme')}catch{}
theme(pref?pref==='dark':matchMedia('(prefers-color-scheme: dark)').matches);
by('theme').onclick=()=>{const dark=document.documentElement.dataset.theme!=='dark';theme(dark);try{localStorage.setItem('esercizi-aifa-theme',dark?'dark':'light')}catch{}};
function online(){by('offline').hidden=navigator.onLine}for(const event of ['online','offline'])window.addEventListener(event,online);online();
if('serviceWorker' in navigator&&isSecureContext)navigator.serviceWorker.register('./inf-sw.js').catch(()=>{});
