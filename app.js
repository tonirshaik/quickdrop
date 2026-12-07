const $=s=>document.querySelector(s);
const CHUNK=128*1024, PFX='quickdrop-v1-';
let room=localStorage.getItem('qd_room'), peer, conn, timer, rx=null, queue=[], busy=false;
if(!room){room=[...crypto.getRandomValues(new Uint8Array(8))].map(b=>(b%36).toString(36)).join('');localStorage.setItem('qd_room',room)}
$('#room').value=room;
$('#auto').checked=localStorage.getItem('qd_auto')!=='0';
$('#auto').onchange=e=>localStorage.setItem('qd_auto',e.target.checked?'1':'0');
$('#saveRoom').onclick=()=>{const v=$('#room').value.trim().toLowerCase().replace(/[^a-z0-9-]/g,'');
  if(v.length<4)return alert('কমপক্ষে ৪ অক্ষরের রুম আইডি দিন');
  room=v;localStorage.setItem('qd_room',v);start()};

function status(t,c){const s=$('#status');s.textContent=t;s.className='pill '+c}
function again(){clearTimeout(timer);timer=setTimeout(start,3000)}

// প্রথম ডিভাইস = A (হোস্ট), পরেরটা = B (A-তে কানেক্ট করে)
function start(){
  clearTimeout(timer);try{peer&&peer.destroy()}catch(e){}
  conn=null;status('ওয়েটিং…','wait');tryRole('A');
}
function tryRole(role){
  const p=role==='A'?new Peer(PFX+room+'-A'):new Peer();peer=p;
  p.on('open',()=>{if(role==='B')link(p.connect(PFX+room+'-A',{reliable:true,serialization:'raw'}))});
  p.on('connection',c=>{if(conn&&conn.open){c.close();return}link(c)});
  p.on('disconnected',()=>{if(!p.destroyed)try{p.reconnect()}catch(e){}});
  p.on('error',e=>{
    if(p!==peer)return;
    if(e.type==='unavailable-id'){p.destroy();if(role==='A')tryRole('B');else{status('রুম ভর্তি / ওয়েটিং…','wait');again()}}
    else{status('ওয়েটিং…','wait');again()}
  });
}
function link(c){
  conn=c;
  c.on('open',()=>{status('কানেক্টেড ✔','ok');pump();
    setTimeout(async()=>{const t=await netType(c);if(t&&conn===c)status('কানেক্টেড ✔ • '+t,'ok')},1500)});
  c.on('data',onData);
  c.on('close',()=>{SF=null;DH=null;RF=null;okW&&okW(null);if(ackW){const r=ackW;ackW=null;r()}if(conn===c){conn=null;status('ওয়েটিং…','wait');again()}});
  c.on('error',()=>{});
}

// ---------- পাঠানো ----------
let okW=null, ackW=null, acked=0, ackedK=0, SF=null, DH=null, RF=null;
function folderUp(){const w=(done,total,speed,ext)=>{const d=SF.done+done;SF.up(d,SF.total,d/1048576/Math.max((performance.now()-SF.t0)/1000,.001),ext&&String(ext).startsWith('❌')?ext:null)};w.inf=SF.up.inf;return w}
const fmt=n=>n>=1073741824?(n/1073741824).toFixed(2)+' GB':n>1048576?(n/1048576).toFixed(1)+' MB':(n/1024).toFixed(1)+' KB';
function addRow(label){
  const d=document.createElement('div');d.className='t';
  d.innerHTML='<div class="nm"><b></b><span class="pc">0%</span></div><div class="bar"><i></i></div><div class="inf"></div>';
  d.querySelector('b').textContent=label;$('#transfers').prepend(d);
  const inf=d.querySelector('.inf');
  const f=(done,total,speed,ext)=>{
    const p=total?Math.floor(done/total*100):100;
    d.querySelector('i').style.width=p+'%';d.querySelector('.pc').textContent=p+'%';
    inf.textContent=`${fmt(done)} / ${fmt(total)} • ${speed.toFixed(2)} MB/s`;
    if(ext)inf.append(' • ',ext);
  };
  f.inf=inf;return f;
}
function addFiles(list){
  list=list.filter(f=>{if(f.size===0){alert('"'+f.name+'" এর সাইজ ০ — ফোল্ডার হলে আগে ZIP করুন');return false}return true});
  queue.push(...list);pump();
}
async function pump(){
  if(busy||!conn||!conn.open)return;busy=true;
  while(queue.length&&conn&&conn.open){
    try{await sendFile(queue[0]);queue.shift()}catch(e){break}
  }
  busy=false;
}
async function sendFile(f){
  const c=conn,dc=c.dataChannel;dc.bufferedAmountLowThreshold=1<<20;
  if(f._fo){
    c.send(JSON.stringify({t:'fo',n:f._fo.n,c:f._fo.c,s:f._fo.s}));
    const row=addRow('↑ 📁 '+f._fo.n+' ('+f._fo.c+' ফাইল)');row(0,f._fo.s,0);row.inf.textContent='রিসিভারের অপেক্ষা…';
    const ok0=await new Promise(r=>okW=r);okW=null;
    if(ok0===null||!c.open)throw new Error('closed');
    if(!ok0){row.inf.textContent='রিসিভার ফোল্ডার নিতে পারছে না বা বাতিল করেছে — ZIP করে পাঠান';SF=null;return}
    SF={up:row,total:f._fo.s,done:0,n:0,c:f._fo.c,t0:performance.now(),sent:0,sn:0};acked=0;ackedK=0;
  }
  if(f._p&&!SF)return;
  const up=f._p?folderUp():addRow('↑ '+f.name);up(0,f.size,0);
  if(f._p){while(SF.sn-ackedK>48&&c.open)await new Promise(r=>ackW=r);SF.sn++}
  c.send(JSON.stringify({t:'f',n:f.name,s:f.size,y:f.type,p:f._p}));
  up.inf.textContent='রিসিভারের অপেক্ষা… (অপর ডিভাইসে সেভ বাটন চাপতে হতে পারে)';
  const ok=f._p?true:await new Promise(r=>okW=r);okW=null;
  if(ok===null||!c.open)throw new Error('closed');
  if(!ok){up.inf.textContent='রিসিভার বাতিল করেছে';return}
  if(!f._p)acked=0;let off=0,t0=performance.now(),lu=0;
  while(off<f.size){
    if(!c.open)throw new Error('closed');
    if(dc.bufferedAmount>4<<20)await new Promise(r=>dc.addEventListener('bufferedamountlow',r,{once:true}));
    while((f._p?SF.sent+off:off)-acked>64<<20&&c.open)await new Promise(r=>ackW=r);
    const buf=await f.slice(off,off+CHUNK).arrayBuffer();
    c.send(buf);off+=buf.byteLength;
    const now=performance.now();
    if(now-lu>120){lu=now;up(off,f.size,off/1048576/((now-t0)/1000))}
  }
  c.send(JSON.stringify({t:'e'}));
  up(f.size,f.size,f.size/1048576/Math.max((performance.now()-t0)/1000,.001),'✔ পাঠানো শেষ');
  if(f._p&&SF){SF.sent+=f.size;SF.done+=f.size;SF.n++;if(SF.n>=SF.c)SF.up(SF.total,SF.total,SF.total/1048576/Math.max((performance.now()-SF.t0)/1000,.001),'✔ ফোল্ডার পাঠানো শেষ')}
}
$('#file').onchange=e=>{addFiles([...e.target.files]);e.target.value=''};
const dz=$('#drop');
['dragenter','dragover'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.add('over')}));
['dragleave','drop'].forEach(ev=>dz.addEventListener(ev,e=>{e.preventDefault();dz.classList.remove('over')}));
function addFolder(n,fs){
  if(!fs.length)return alert('ফোল্ডারটি খালি');
  fs[0]._fo={n,c:fs.length,s:fs.reduce((a,f)=>a+f.size,0)};
  for(const f of fs)queue.push(f);pump();
}
async function walk(en,path,out){
  if(en.isFile){const f=await new Promise((ok,er)=>en.file(ok,er));f._p=path+en.name;out.push(f)}
  else{const rd=en.createReader();const all=[];
    for(;;){const b=await new Promise((ok,er)=>rd.readEntries(ok,er));if(!b.length)break;all.push(...b)}
    for(const x of all)await walk(x,path+en.name+'/',out)}
}
dz.addEventListener('drop',async e=>{
  const ents=[...e.dataTransfer.items].map(i=>i.webkitGetAsEntry&&i.webkitGetAsEntry()).filter(Boolean);
  const files=[];
  for(const en of ents){
    if(en.isFile)files.push(await new Promise((ok,er)=>en.file(ok,er)));
    else{const out=[];await walk(en,'',out);addFolder(en.name,out)}
  }
  addFiles(files);
});
$('#pickDir').onclick=()=>$('#dirIn').click();
$('#dirIn').onchange=e=>{const fs=[...e.target.files];e.target.value='';fs.forEach(f=>f._p=f.webkitRelativePath);addFolder(fs[0]?fs[0].webkitRelativePath.split('/')[0]:'',fs)};
function folderIn(m){
  const row=addRow('↓ 📁 '+m.n+' ('+m.c+' ফাইল)');row(0,m.s,0);
  if(!window.showDirectoryPicker){row.inf.textContent='এই ব্রাউজারে ফোল্ডার রিসিভ হয় না (পিসিতে Chrome/Edge লাগবে)';send({t:'no'});return}
  const b=document.createElement('button');b.textContent='📁 কোথায় সেভ হবে বেছে নিন';
  b.onclick=async()=>{
    try{DH=await showDirectoryPicker({mode:'readwrite'});b.remove();RF={up:row,total:m.s,c:m.c,done:0,n:0,t0:performance.now()};send({t:'ok'})}
    catch(e){b.remove();row.inf.textContent='বাতিল';send({t:'no'})}
  };
  row.inf.after(b);
}
async function openIn(p){
  const a=p.split('/').filter(x=>x&&x!=='.'&&x!=='..');let d=DH;
  for(const x of a.slice(0,-1))d=await d.getDirectoryHandle(x,{create:true});
  return (await d.getFileHandle(a[a.length-1],{create:true})).createWritable();
}
function recvUp(){return(done,total,speed,ext)=>{const d=RF.done+done;RF.up(d,RF.total,d/1048576/Math.max((performance.now()-RF.t0)/1000,.001),ext&&String(ext).startsWith('❌')?ext:null)}}
function folderDone(r){
  if(r.f&&RF){RF.done+=r.s;RF.n++;if(RF.n>=RF.c){const t=RF.total;RF.up(t,t,t/1048576/Math.max((performance.now()-RF.t0)/1000,.001),'✔ ফোল্ডার সেভ হয়েছে')}}
}

// ---------- রিসিভ ----------
const BIG=256<<20;
const send=o=>conn&&conn.open&&conn.send(JSON.stringify(o));
function onData(d){
  if(typeof d==='string'){
    const m=JSON.parse(d);
    if(m.t==='x')return addText(m.v);
    if(m.t==='ok'){okW&&okW(true);return}
    if(m.t==='no'){okW&&okW(false);return}
    if(m.t==='a'){acked=m.n;if(m.k!=null)ackedK=m.k;if(ackW){const r=ackW;ackW=null;r()}return}
    if(m.t==='fo')return folderIn(m);
    if(m.t==='f')return begin(m);
    if(m.t==='e'&&rx)return finish();
  }else if(rx)chunk(d);
}
function begin(m){
  if(m.p&&RF&&DH){
    const r=rx={fp:1,s:m.s,w:null,bad:0,chain:null};
    r.chain=openIn(m.p).then(w=>{r.w=w}).catch(()=>{r.bad=1});
    return;
  }
  const r=rx={n:m.n,s:m.s,y:m.y,parts:[],got:0,wr:0,la:0,t0:performance.now(),lu:0,up:m.p&&RF?recvUp():addRow('↓ '+m.n),w:null,chain:Promise.resolve()};
  r.up(0,m.s,0);
  if(m.p){if(!DH){rx=null;send({t:'no'});return}openIn(m.p).then(w=>{r.w=w;r.f=1;send({t:'ok'})}).catch(()=>{rx=null;send({t:'no'})})}
  else if(m.s>=BIG&&window.showSaveFilePicker){
    const b=document.createElement('button');b.textContent='💾 সেভ করে রিসিভ শুরু করুন';
    b.onclick=async()=>{
      try{const h=await showSaveFilePicker({suggestedName:m.n});r.w=await h.createWritable();b.remove();r.t0=performance.now();send({t:'ok'})}
      catch(e){b.remove();r.up.inf.textContent='বাতিল';rx=null;send({t:'no'})}
    };
    r.up.inf.after(b);
  }else send({t:'ok'});
}
function chunk(d){
  if(rx.fp){
    const r=rx,L=d.byteLength;RF.got=(RF.got||0)+L;
    r.chain=r.chain.then(()=>r.w&&r.w.write(d)).catch(()=>{r.bad=1}).then(()=>{RF.wr=(RF.wr||0)+L;if(RF.wr-(RF.la||0)>=4<<20){RF.la=RF.wr;send({t:'a',n:RF.wr,k:RF.n})}});
    const now=performance.now();
    if(now-(RF.lu||0)>120){RF.lu=now;RF.up(RF.got,RF.total,RF.got/1048576/Math.max((now-RF.t0)/1000,.001))}
    return;
  }
  const r=rx;r.got+=d.byteLength;
  if(r.w){
    r.chain=r.chain.then(()=>r.w.write(d)).then(()=>{r.wr+=d.byteLength;if(r.wr-r.la>=4<<20){r.la=r.wr;send({t:'a',n:r.wr})}});
  }else if(r.got-r.la>=4<<20){r.la=r.got;send({t:'a',n:r.got})}
  const now=performance.now();
  if(now-r.lu>120){r.lu=now;r.up(r.got,r.s,r.got/1048576/((now-r.t0)/1000))}
}
async function finish(){
  const r=rx;rx=null;
  if(r.fp){
    r.chain=r.chain.then(()=>r.w&&r.w.close()).catch(()=>{r.bad=1}).then(()=>{
      if(r.bad)RF.bad=(RF.bad||0)+1;
      RF.n++;send({t:'a',n:RF.wr||0,k:RF.n});
      if(RF.n>=RF.c){const t=RF.total,d=performance.now()-RF.t0;RF.up(t,t,t/1048576/Math.max(d/1000,.001),RF.bad?'⚠ '+RF.bad+'টি ফাইল সেভ হয়নি':'✔ ফোল্ডার সেভ হয়েছে')}
    });
    return;
  }
  const sp=()=>r.got/1048576/Math.max((performance.now()-r.t0)/1000,.001);
  if(r.w){
    try{await r.chain;await r.w.close();r.up(r.s,r.s,sp(),'✔ ডিস্কে সেভ হয়েছে');folderDone(r)}
    catch(e){r.up(r.got,r.s,sp(),'❌ সেভ ব্যর্থ: '+e.message)}
    return;
  }
  const blob=new Blob(r.parts,{type:r.y||'application/octet-stream'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=r.n;a.textContent='⬇ Download';
  r.up(r.s,r.s,sp(),a);
  if($('#auto').checked)a.click();
}

// ---------- টেক্সট ----------
$('#sendTxt').onclick=()=>{
  const v=$('#txt').value;if(!v.trim())return;
  if(!conn||!conn.open)return alert('কানেক্ট হয়নি');
  conn.send(JSON.stringify({t:'x',v}));$('#txt').value='';
};
function addText(v){
  const d=document.createElement('div');d.className='msg';
  const s=document.createElement('span');s.textContent=v;
  const b=document.createElement('button');b.textContent='Copy';
  b.onclick=async()=>{try{await navigator.clipboard.writeText(v)}catch(e){const t=document.createElement('textarea');t.value=v;document.body.append(t);t.select();document.execCommand('copy');t.remove()}b.textContent='✔';setTimeout(()=>b.textContent='Copy',1200)};
  d.append(s,b);$('#texts').prepend(d);
}

// ---------- PWA ----------
let dp;addEventListener('beforeinstallprompt',e=>{e.preventDefault();dp=e;$('#install').hidden=false});
$('#install').onclick=()=>{dp&&dp.prompt();$('#install').hidden=true};
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
addEventListener('online',start);
addEventListener('pagehide',()=>{try{peer&&peer.destroy()}catch(e){}});
start();

async function netType(c){
  try{
    const st=await c.peerConnection.getStats();let pair=null;
    st.forEach(r=>{if(r.type==='transport'&&r.selectedCandidatePairId)pair=st.get(r.selectedCandidatePairId)});
    if(!pair)st.forEach(r=>{if(r.type==='candidate-pair'&&r.nominated&&r.state==='succeeded')pair=r});
    if(!pair)return '';
    const t=[st.get(pair.localCandidateId),st.get(pair.remoteCandidateId)].map(x=>x&&x.candidateType);
    if(t.includes('relay'))return 'Relay (ধীর)';
    return t.every(x=>x==='host')?'LAN (দ্রুত)':'Direct';
  }catch(e){return ''}
}
