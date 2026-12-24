'use strict';
const $ = id => document.getElementById(id);
const TZ='Asia/Pontianak', SPBU='SPBU 64.688.07', COMPANY='PT. TRI ASTAMI PETEOLIUM';
const MAX_GPS_AGE=30000, MAP_TIMEOUT=8500, TILE_URL='https://tile.openstreetmap.org';
let lastReverseAt=0;const addressCache=new Map();
let stream=null, facing='environment', watchId=null, gps=null, heading=null, mode='auto', busy=false, result=null, previewURL=null, installPrompt=null, starting=false, sensorListening=false;
const video=$('video');
const parts=(d,opts)=>Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:TZ,...opts}).formatToParts(d).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
function dateInputs(d=new Date()){
 const p=parts(d,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute+':'+p.second};
}
function dateLabel(d){return new Intl.DateTimeFormat('id-ID',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:TZ}).format(d);}
function timeLabel(d){const p=dateInputs(d);return p.time+' WIB';}
function showMessage(s,kind=''){const el=$('message');el.textContent=s;el.className='message '+kind;}
function chooseMode(which){
 mode=which; const manual=which==='manual'; $('autoMode').classList.toggle('selected',!manual);$('manualMode').classList.toggle('selected',manual);$('autoMode').setAttribute('aria-pressed',String(!manual));$('manualMode').setAttribute('aria-pressed',String(manual));
 $('manualFields').hidden=!manual;$('modeBadge').textContent=manual?'Manual':'Otomatis';$('modeBadge').classList.toggle('manual',manual);
 $('modeNote').textContent=manual?'Tanggal dan jam laporan dapat dipilih. Foto tetap mencantumkan waktu pengambilan asli dari perangkat serta label Manual.':'Tanggal dan waktu mengikuti jam perangkat. Hari ditentukan otomatis.';
 if(manual&&!$('reportDate').value){const v=dateInputs();$('reportDate').value=v.date;$('reportTime').value=v.time;}
}
$('autoMode').onclick=()=>chooseMode('auto');$('manualMode').onclick=()=>chooseMode('manual');
function reportTime(captured){
 if(mode==='auto')return {source:'otomatis',iso:captured.toISOString(),date:dateInputs(captured).date,time:dateInputs(captured).time};
 const date=$('reportDate').value,time=$('reportTime').value;
 if(!date||!time)throw new Error('Isi tanggal dan jam laporan manual terlebih dahulu.');
 const v=time.length===5?time+':00':time, d=new Date(date+'T'+v+'+07:00');
 if(!Number.isFinite(+d)||dateInputs(d).date!==date||dateInputs(d).time!==v)throw new Error('Tanggal atau waktu manual tidak valid.');
 return {source:'manual',iso:d.toISOString(),date,time:v};
}
function freshGPS(){return gps && Date.now()-gps.timestamp>=-5000 && Date.now()-gps.timestamp<=MAX_GPS_AGE;}
function coordsText(position){return position.coords.latitude.toFixed(6)+', '+position.coords.longitude.toFixed(6);}
function cardinal(deg){return ['U','TL','T','TG','S','BD','B','BL'][Math.round(deg/45)%8];}
function headingNow(){return heading && Date.now()-heading.received<7000 ? {...heading}:null;}
function tick(){
 const now=new Date();$('today').textContent=dateLabel(now);$('clock').textContent=dateInputs(now).time;
 if(gps){
  const fresh=freshGPS(), a=gps.coords.accuracy;
  $('gpsState').textContent=fresh?'± '+Math.round(a)+' m':'Perlu diperbarui';
  $('gpsState').className=fresh&&a<=20?'good':'warn';
  $('gpsDetails').textContent=fresh?'GPS aktif · estimasi akurasi':'Tekan Perbarui GPS';
  $('liveCoords').textContent=coordsText(gps);
 }
 const h=headingNow();
 if(h){$('liveHeading').textContent=Math.round(h.deg)%360+'° '+cardinal(h.deg);$('needle').style.transform='rotate('+(-h.deg)+'deg)';$('compassState').textContent=Math.round(h.deg)%360+'° '+cardinal(h.deg);$('compassState').className='good';$('compassDetails').textContent=h.method;}
 else if(stream){$('liveHeading').textContent='—';$('compassState').textContent='Belum tersedia';$('compassState').className='warn';$('compassDetails').textContent='Izinkan/kalibrasi sensor';}
 $('shutter').disabled=busy||!stream||video.readyState<2||!freshGPS();
 $('switch').disabled=busy||!stream||starting;
 $('refreshGps').disabled=busy||!stream;
 $('enableCompass').disabled=busy||!stream;
}
setInterval(tick,1000);tick();
function gotPosition(p){const c=p.coords;if(!Number.isFinite(c.latitude)||!Number.isFinite(c.longitude)||!Number.isFinite(c.accuracy))return;gps=p;tick();if(!busy)showMessage(c.accuracy>30?'GPS tersedia, tetapi akurasi rendah. Coba area terbuka.':'GPS siap. Foto dapat diambil.',c.accuracy>30?'':'success');}
function gpsError(e){$('gpsState').textContent='GPS tidak tersedia';$('gpsState').className='warn';$('gpsDetails').textContent=e.code===1?'Izin lokasi ditolak':'Belum memperoleh posisi';if(!freshGPS())showMessage(e.code===1?'Izinkan akses lokasi presisi pada Chrome/HP.':'Lokasi belum ditemukan. Coba di tempat terbuka.','error');}
function watchGPS(){
 if(!navigator.geolocation){showMessage('Perangkat/browser tidak mendukung lokasi.','error');return;}
 if(watchId!==null)navigator.geolocation.clearWatch(watchId);
 watchId=navigator.geolocation.watchPosition(gotPosition,gpsError,{enableHighAccuracy:true,maximumAge:0,timeout:18000});
}
$('refreshGps').onclick=()=>{showMessage('Mencari posisi GPS terbaru…');watchGPS();};
function norm(v){return ((v%360)+360)%360;}
function orient(e){
 let deg=null, method='';
 if(Number.isFinite(e.webkitCompassHeading)&&e.webkitCompassHeading>=0){
  deg=norm(e.webkitCompassHeading);method='Arah atas perangkat (sensor)';
 }else if((e.absolute===true||e.type==='deviceorientationabsolute')&&[e.alpha,e.beta,e.gamma].every(Number.isFinite)){
  const a=e.alpha*Math.PI/180,b=e.beta*Math.PI/180,g=e.gamma*Math.PI/180;
  const east=-(Math.cos(a)*Math.sin(g)+Math.sin(a)*Math.sin(b)*Math.cos(g));
  const north=-(Math.sin(a)*Math.sin(g)-Math.cos(a)*Math.sin(b)*Math.cos(g));
  if(facing==='user'){ // front-facing lens points along positive z
   if(Math.hypot(east,north)>.2){deg=norm(Math.atan2(-east,-north)*180/Math.PI);method='Arah lensa (sensor)';}
  }else if(Math.hypot(east,north)>.2){deg=norm(Math.atan2(east,north)*180/Math.PI);method='Arah lensa (sensor)';}
  if(deg===null){deg=norm(360-e.alpha+(screen.orientation?.angle||0));method='Arah atas perangkat (sensor)';}
 }
 if(deg!==null){heading={deg,method,received:Date.now(),accuracy:Number.isFinite(e.webkitCompassAccuracy)&&e.webkitCompassAccuracy>=0?e.webkitCompassAccuracy:null};tick();}
}
async function activateCompass(){
 if(!('DeviceOrientationEvent' in window)){showMessage('Kompas tidak didukung oleh browser/perangkat.','error');return;}
 try{
  if(typeof DeviceOrientationEvent.requestPermission==='function'){
   const p=await DeviceOrientationEvent.requestPermission();if(p!=='granted')throw new Error('Izin tidak diberikan');
  }
  if(!sensorListening){window.addEventListener('deviceorientationabsolute',orient,true);window.addEventListener('deviceorientation',orient,true);sensorListening=true;}
  if(stream)showMessage('Kompas diaktifkan. Jika belum terbaca, gerakkan HP membentuk angka 8.');
 }catch(err){showMessage('Kompas belum diizinkan. Foto akan mencatat arah tidak tersedia.','error');}
}
$('enableCompass').onclick=activateCompass;
async function openCamera(){
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia){showMessage('Kamera GPS memerlukan situs HTTPS (atau localhost).','error');return;}
 if(starting)return;starting=true;$('start').disabled=true;
 try{
  if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;}
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1080}},audio:false});
  video.srcObject=stream;await video.play();
  $('cameraOverlay').hidden=true;$('camStatus').classList.add('active');$('camStatus').innerHTML='<i></i> Kamera aktif';
  showMessage('Kamera aktif. Mencari GPS…');watchGPS();
 }catch(e){if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;} $('cameraOverlay').hidden=false;$('camStatus').classList.remove('active');$('camStatus').innerHTML='<i></i> Siaga';showMessage('Kamera gagal dibuka. Izinkan kamera dan pastikan tidak dipakai aplikasi lain.','error');}
 finally{starting=false;$('start').disabled=false;tick();}
}
$('start').onclick=()=>{activateCompass();openCamera();};
$('switch').onclick=()=>{facing=facing==='environment'?'user':'environment';heading=null;openCamera();};
function canvasBlob(canvas,quality=.94){return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Gagal membuat file foto.')),'image/jpeg',quality));}
const sha=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
const strSha=s=>sha(new TextEncoder().encode(s));
function loadImage(url,cross=true,timeout=MAP_TIMEOUT){
 return new Promise((resolve,reject)=>{const img=new Image();let timer=setTimeout(()=>{img.src='';reject(new Error('Waktu memuat habis'));},timeout);
  if(cross)img.crossOrigin='anonymous';img.onload=()=>{clearTimeout(timer);resolve(img);};img.onerror=()=>{clearTimeout(timer);reject(new Error('Gagal memuat gambar'));};img.src=url;
 });
}
async function addressFor(lat,lon){
 const key=lat.toFixed(6)+','+lon.toFixed(6);if(addressCache.has(key))return addressCache.get(key);const wait=Math.max(0,1100-(Date.now()-lastReverseAt));if(wait)await new Promise(r=>setTimeout(r,wait));lastReverseAt=Date.now();
 const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),MAP_TIMEOUT);
 try{const url=new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');url.search=new URLSearchParams({latitude:String(lat),longitude:String(lon),localityLanguage:'id'}).toString();
  const r=await fetch(url,{signal:controller.signal});if(!r.ok)throw new Error('Lokasi tidak ditemukan');
  const d=await r.json();const names=[d.locality,d.city,d.principalSubdivision,d.countryName].filter(x=>typeof x==='string'&&x.trim());const addr=[...new Set(names)].join(', ')||null;if(addr){if(addressCache.size>=50)addressCache.clear();addressCache.set(key,addr);}return addr;
 }catch(_){return null;}finally{clearTimeout(timer);}
}
async function mapFor(lat,lon){
 const z=16, n=2**z, rad=Math.max(-85.05112878,Math.min(85.05112878,lat))*Math.PI/180;
 const x=(lon+180)/360*n*256,y=(1-Math.asinh(Math.tan(rad))/Math.PI)/2*n*256;
 const w=420,h=300,left=x-w/2,top=y-h/2, minX=Math.floor(left/256),maxX=Math.floor((left+w-1)/256),minY=Math.floor(top/256),maxY=Math.floor((top+h-1)/256);
 const c=document.createElement('canvas');c.width=w;c.height=h;const cx=c.getContext('2d');cx.fillStyle='#e1e8e3';cx.fillRect(0,0,w,h);
 const tiles=[];
 for(let tx=minX;tx<=maxX;tx++)for(let ty=minY;ty<=maxY;ty++){if(ty<0||ty>=n)continue;tiles.push(loadImage(TILE_URL+'/'+z+'/'+((tx%n+n)%n)+'/'+ty+'.png').then(im=>({im,dx:tx*256-left,dy:ty*256-top})));}
 try{
  for(const tile of await Promise.all(tiles))cx.drawImage(tile.im,Math.round(tile.dx),Math.round(tile.dy),256,256);
  // Real map center = actual coordinates. No synthetic road labels.
  cx.fillStyle='#d7283b';cx.strokeStyle='white';cx.lineWidth=4;cx.beginPath();cx.arc(w/2,h/2-15,14,0,Math.PI*2);cx.fill();cx.stroke();cx.beginPath();cx.moveTo(w/2-8,h/2-5);cx.lineTo(w/2,h/2+12);cx.lineTo(w/2+8,h/2-5);cx.closePath();cx.fill();cx.fillStyle='white';cx.beginPath();cx.arc(w/2,h/2-15,4,0,Math.PI*2);cx.fill();
  cx.font='15px Arial';const credit='© OpenStreetMap contributors';const tw=cx.measureText(credit).width;cx.fillStyle='#fffffff0';cx.fillRect(w-tw-10,h-23,tw+10,23);cx.fillStyle='#173143';cx.fillText(credit,w-tw-5,h-5);
  cx.getImageData(0,0,1,1); // Detect unavailable CORS before drawing on export canvas.
  return c;
 }catch(_){return null;}
}
function text(ctx,s,x,y,size=20,color='#fff',weight='400'){ctx.font=weight+' '+size+'px Arial, sans-serif';ctx.fillStyle=color;ctx.fillText(s,x,y);}
function cut(ctx,s,width){if(ctx.measureText(s).width<=width)return s;while(s.length&&ctx.measureText(s+'…').width>width)s=s.slice(0,-1);return s+'…';}
function wrap(ctx,s,width,maxLines){
 const list=String(s).split(/\s+/),lines=[];let line='';
 for(const word of list){let next=line?line+' '+word:word;if(ctx.measureText(next).width>width&&line){lines.push(line);line=word;}else line=next;}
 if(line)lines.push(line);
 if(lines.length>maxLines){lines[maxLines-1]+= ' …';lines.length=maxLines;}
 return lines.map(l=>cut(ctx,l,width));
}
function boxed(ctx,x,y,w,h,r,color){ctx.fillStyle=color;ctx.beginPath();if(typeof ctx.roundRect==='function')ctx.roundRect(x,y,w,h,r);else ctx.rect(x,y,w,h);ctx.fill();}
async function watermark(raw,meta,map,code){
 // Draw the information over the original camera frame, without extending
 // the canvas. Adjust the watermark size for portrait and landscape photos.
 const W=1000,H=305,margin=Math.max(3,raw.width*.018);
 const scale=Math.min((raw.width-2*margin)/W,raw.height*.42/H);
 const panelWidth=W*scale,panelHeight=H*scale;
 const left=margin,top=raw.height-margin-panelHeight;
 const out=document.createElement('canvas');out.width=raw.width;out.height=raw.height;
 const ctx=out.getContext('2d');ctx.drawImage(raw,0,0);
 ctx.save();ctx.translate(left,top);ctx.scale(scale,scale);
 boxed(ctx,0,0,W,H,12,'rgba(9,18,31,0.82)');
 // A small brand accent stays within the image.
 boxed(ctx,13,8,974,4,2,'#e52b3b');
 boxed(ctx,15,19,183,44,6,'#ffffff');
 try{const brand=await loadImage('assets/pertamina.svg',false,2000);ctx.drawImage(brand,23,22,167,38);}catch(_){text(ctx,'PERTAMINA',24,47,20,'#15213a','700');}
 text(ctx,SPBU,211,36,24,'#ffffff','700');text(ctx,COMPANY,211,58,18,'#c7daea','600');
 const manual=meta.report.source==='manual';
 const badge=manual?'WAKTU LAPORAN MANUAL':'WAKTU OTOMATIS';
 ctx.font='700 15px Arial';const bw=ctx.measureText(badge).width+17;
 boxed(ctx,984-bw,23,bw,28,5,manual?'#614b29':'#264762');
 text(ctx,badge,992-bw,42,15,manual?'#ffd091':'#c5e8ff','700');
 ctx.fillStyle='rgba(202,224,241,.35)';ctx.fillRect(15,68,970,1);

 const mapX=15,mapY=79,mapW=243,mapH=174;
 boxed(ctx,mapX,mapY,mapW,mapH,7,'rgba(35,53,74,.95)');
 if(map){
  ctx.save();ctx.beginPath();if(ctx.roundRect)ctx.roundRect(mapX,mapY,mapW,mapH,7);else ctx.rect(mapX,mapY,mapW,mapH);ctx.clip();ctx.drawImage(map,mapX,mapY,mapW,mapH);ctx.restore();
  ctx.textAlign='center';text(ctx,'© OpenStreetMap contributors',mapX+mapW/2,269,11,'#d7e8f4','500');ctx.textAlign='left';
 }else{
  ctx.textAlign='center';text(ctx,'PETA TIDAK TERSEDIA',mapX+mapW/2,mapY+76,15,'#e0ecf7','700');
  text(ctx,meta.mapRequested?'Jaringan / layanan peta':'Peta dinonaktifkan',mapX+mapW/2,mapY+99,13,'#a9bdd1');ctx.textAlign='left';
 }

 const x=276,max=708,d=new Date(meta.report.iso),captured=new Date(meta.capturedISO);
 text(ctx,dateLabel(d),x,92,23,'#f4f8fc','700');
 text(ctx,timeLabel(d),x,125,34,'#ffffff','700');
 const original='Pengambilan (jam perangkat): '+dateLabel(captured)+' · '+timeLabel(captured);
 ctx.font='400 16px Arial';text(ctx,cut(ctx,original,max),x,146,16,'#d3e0ee','400');
 text(ctx,'LOKASI (PERKIRAAN AREA)',x,165,13,'#a6c8e6','700');
 ctx.font='600 20px Arial';
 const address=wrap(ctx,meta.address||'Alamat tidak tersedia. Gunakan koordinat.',max,2);
 address.forEach((line,i)=>text(ctx,line,x,185+i*21,20,'#ffffff','600'));
 text(ctx,'Koordinat: '+meta.gps.latitude.toFixed(6)+', '+meta.gps.longitude.toFixed(6),x,227,20,'#ffffff','700');
 text(ctx,'GPS: ± '+Math.round(meta.gps.accuracy)+' m (estimasi)',x,247,17,'#a8f2ce','600');
 const h=meta.heading;ctx.font='600 17px Arial';
 text(ctx,cut(ctx,h?'Kompas: '+(Math.round(h.deg)%360)+'° '+cardinal(h.deg)+' · '+h.method:'Kompas: tidak tersedia',max),x,268,17,'#f0f5fa','600');
 ctx.fillStyle='rgba(202,224,241,.35)';ctx.fillRect(15,279,970,1);
 text(ctx,'ID FOTO: '+code,15,298,16,'#c1e1fc','700');
 ctx.textAlign='right';text(ctx,'SHA-256 · cek file JSON',985,298,14,'#d1e2f0','600');ctx.textAlign='left';
 ctx.restore();return out;
}

function saveBlob(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),40000);}
$('shutter').onclick=async ()=>{
 if(busy||!stream||!freshGPS()){showMessage('GPS belum tersedia atau sudah kedaluwarsa. Perbarui GPS.','error');return;}
 try{
  const captured=new Date(),report=reportTime(captured),pos=gps,comp=headingNow();
  if(!video.videoWidth||!video.videoHeight)throw new Error('Gambar kamera belum tersedia.');
  busy=true;tick();showMessage('Mengambil foto dan memuat peta…');
  const raw=document.createElement('canvas'),ratio=Math.min(1,2200/Math.max(video.videoWidth,video.videoHeight));raw.width=Math.round(video.videoWidth*ratio);raw.height=Math.round(video.videoHeight*ratio);raw.getContext('2d').drawImage(video,0,0,raw.width,raw.height);
  // Only the frame captured at shutter press is used; no gallery/import mode.
  const rawBlob=await canvasBlob(raw,.97), rawHash=await sha(await rawBlob.arrayBuffer());
  const lat=pos.coords.latitude,lon=pos.coords.longitude,allow=$('allowMap').checked;
  const [addr,map]=allow?await Promise.all([addressFor(lat,lon),mapFor(lat,lon)]):[null,null];
  const meta={schema:'gps-camera-spbu/1',station:SPBU,company:COMPANY,captureId:crypto.randomUUID(),capturedISO:captured.toISOString(),timeSource:'device-clock',timeZone:TZ,report,gps:{latitude:lat,longitude:lon,accuracy:pos.coords.accuracy,measuredISO:new Date(pos.timestamp).toISOString()},heading:comp?{deg:comp.deg,method:comp.method,accuracy:comp.accuracy,measuredISO:new Date(comp.received).toISOString()}:null,mapRequested:allow,mapAvailable:!!map,address:addr,addressSource:addr?'BigDataCloud client-side reverse geocoding':null,rawImageSha256:rawHash};
  const digest=await strSha(JSON.stringify(meta)), short=digest.slice(0,20).toUpperCase().match(/.{1,5}/g).join('-'),code='GPS-'+short;
  const canvas=await watermark(raw,meta,map,code), blob=await canvasBlob(canvas,.94), jpgHash=await sha(await blob.arrayBuffer());
  const proof={meta,code,metadataSha256:digest,photoSha256:jpgHash,notice:'Hash is an integrity check only, not a trusted signature or proof of unspoofed location/time.'};
  const name='SPBU-6468807-'+captured.toISOString().replace(/[:.]/g,'-')+'-'+digest.slice(0,8);
  result={blob,proof,name};
  if(previewURL)URL.revokeObjectURL(previewURL);previewURL=URL.createObjectURL(blob);$('photo').src=previewURL;
  $('photoCode').textContent=code;$('photoInfo').textContent=(report.source==='manual'?'Waktu laporan manual':'Waktu otomatis')+' · GPS ± '+Math.round(pos.coords.accuracy)+' m';
  $('openMap').href='https://www.openstreetmap.org/?mlat='+encodeURIComponent(lat)+'&mlon='+encodeURIComponent(lon)+'#map=17/'+lat+'/'+lon;
  $('result').hidden=false;showMessage('Foto berhasil dibuat.'+(allow&&!map?' Peta tidak dapat dimuat.':''),'success');$('result').scrollIntoView({behavior:'smooth',block:'start'});
 }catch(err){showMessage(err.message||'Gagal mengambil foto.','error');}
 finally{busy=false;tick();}
};
$('download').onclick=()=>{if(result)saveBlob(result.blob,result.name+'.jpg');};
$('downloadProof').onclick=()=>{if(result)saveBlob(new Blob([JSON.stringify(result.proof,null,2)],{type:'application/json'}),result.name+'.json');};
$('share').onclick=async ()=>{
 if(!result)return;const file=new File([result.blob],result.name+'.jpg',{type:'image/jpeg'});
 try{if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:'Foto dokumentasi SPBU'});}else{saveBlob(result.blob,file.name);showMessage('Bagikan dari galeri atau file hasil unduhan.');}}catch(e){if(e.name!=='AbortError')showMessage('Tidak dapat membagikan foto. Simpan dahulu.','error');}
};
$('verifyBtn').onclick=async()=>{
 const image=$('checkImage').files[0],proof=$('checkJson').files[0],m=$('verifyMessage');
 if(!image||!proof){m.textContent='Pilih foto dan data JSON terlebih dahulu.';return;}
 try{if(proof.size>1000000)throw new Error('File JSON terlalu besar.');const p=JSON.parse(await proof.text());
 const md=await strSha(JSON.stringify(p.meta)), id='GPS-'+md.slice(0,20).toUpperCase().match(/.{1,5}/g).join('-');
 const hash=await sha(await image.arrayBuffer());
 if(hash===p.photoSha256&&md===p.metadataSha256&&id===p.code){m.textContent='Cocok dengan data JSON: byte foto dan metadata tidak berbeda dari nilai hash yang disimpan. Kode '+id+'.';m.style.color='#83e3b5';}
 else{m.textContent='Tidak cocok. Foto atau metadata telah berubah, atau file bukan pasangannya.';m.style.color='#ffaeae';}
 }catch(e){m.textContent='Data pemeriksaan tidak valid.';m.style.color='#ffaeae';}
};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('install').hidden=false;});
$('install').onclick=async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$('install').hidden=true;};
window.addEventListener('appinstalled',()=>{$('install').hidden=true;});
if('serviceWorker'in navigator&&window.isSecureContext)navigator.serviceWorker.register('sw.js').catch(()=>{});
window.addEventListener('pagehide',()=>{if(stream)stream.getTracks().forEach(t=>t.stop());if(watchId!==null)navigator.geolocation.clearWatch(watchId);});
