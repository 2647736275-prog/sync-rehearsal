'use strict';
const by=id=>document.getElementById(id);
let mode='static',timer,generation=0,active=false,guestParts=[];
function warn(text){
  by('notice').textContent=text;
  by('notice').hidden=false;
  clearTimeout(warn.timer);
  warn.timer=setTimeout(()=>by('notice').hidden=true,4500);
}
async function api(path,method='GET',data,signal){
  const body=data instanceof FormData||typeof data==='string'?data:JSON.stringify(data);
  const headers=data&&typeof data==='object'&&!(data instanceof FormData)?{'Content-Type':'application/json'}:{};
  const r=await fetch('/api/'+path,{method,body,headers,signal,cache:'no-store'});
  if(!r.ok){
    let message;
    try{message=(await r.json()).detail}catch{}
    const e=new Error(typeof message==='string'?message:r.status===429?'请一分钟后再试':r.status===413?'文件合计超过 128 MB':'连接失败，请检查排练室是否仍在运行。');
    e.status=r.status;
    throw e;
  }
  return r.json();
}
const request=(path,...args)=>api('scores'+path,...args);
function view(which,title){
  by('title').textContent=title;
  by('status').textContent='';
  for(const id of ['setup','join','ongoing'])by(id).hidden=id!==which;
  by('demo').hidden=which!=='setup';
  by('about').hidden=mode!=='static';
  by('finish').hidden=mode!=='desk';
}
function update(){
  const multi=by('parts').children.length>1;
  by('network').hidden=!multi;
  by('ip').required=multi;
  by('launch').textContent=multi?'创建排练室':'打开乐谱';
  by('add').disabled=by('parts').children.length>=16;
}
function slot(){
  const n=by('parts').children.length,el=document.createElement('article');
  el.className='slot';
  el.innerHTML='<div class="row"><label>声部名称</label></div><input class="voiceName" maxlength="40" required aria-label="声部名称"><label class="drop"><span>＋</span><b>点击选择或拖入乐谱</b><input type="file" multiple required aria-label="选择分谱"></label>';
  const name=el.querySelector('.voiceName'),file=el.querySelector('[type=file]');
  name.value=n?'乐手 '+n:'我的分谱';
  file.accept=(mode==='desk'?'.mscz,.mscx,.pdf,.tiff,.tif,':'')+'.jpg,.jpeg,.webp,.png,.bmp';
  file.onchange=()=>{
    el.querySelector('b').textContent=file.files.length>1?file.files.length+' 张图片':file.files[0]?.name||'点击选择或拖入乐谱';
    if(!n&&file.files.length&&!by('song').value)by('song').value=file.files[0].name.replace(/\.[^.]+$/,'').slice(0,80);
  };
  if(n){
    const remove=document.createElement('button');
    remove.type='button';remove.className='link';remove.textContent='移除';
    remove.onclick=()=>{el.remove();update()};
    el.querySelector('.row').append(remove);
  }
  by('parts').append(el);update();
}
function settings(){
  return {title:by('song').value.trim()||'未命名曲目',bpm:+by('bpm').value,
    meter:+by('meter').value,bars:+by('bars').value,count_in:+by('countin').value};
}
function demo(){
  const c=document.createElement('canvas');c.width=1440;c.height=1350;
  const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,c.width,c.height);
  g.fillStyle='#17191e';g.font='bold 42px sans-serif';g.fillText('四拍练习曲',64,74);
  g.font='28px sans-serif';g.fillText('4 / 4',1280,74);
  const notes=[],points=[],scale=[64,65,67,69,71,72,74,76,77];
  for(let row=0;row<4;row++){
    const y=174+row*306;
    for(let j=0;j<5;j++)g.fillRect(64,y+j*22,1312,3);
    for(let b=0;b<=4;b++){
      const x=64+b*328;
      g.fillRect(x,y,3,90);
      if(b===4)break;
      g.fillText(1+row*4+b,x,y-28);
      for(let t=0;t<4;t++){
        const k=row*16+b*4+t,step=Math.abs(7-(k%14)),cx=x+38+78*t,cy=y+89-step*11;
        g.beginPath();g.ellipse(cx,cy,15,10,-.42,0,Math.PI*2);g.fill();
        g.fillRect(cx+(step>=4?-15:12),cy,3,step>=4?68:-68);
        notes.push([k,scale[step],.8,86]);points.push([k,0,cx/c.width,(y+44)/c.height]);
      }
    }
  }
  const song={id:'demo',title:'四拍练习曲',bars:16,meter:4,count_in:2,bpm:96};
  openReader(song,{id:'demo',name:'示例',local:{pages:[[c.width,c.height]],notes,points},urls:[c.toDataURL()]},false,false,request,warn).catch(e=>warn(e.message));
}
async function localImages(song,files){
  if(files.length>40||files.reduce((n,f)=>n+f.size,0)>32*1024*1024)throw Error('请选择 40 张以内、合计不超过 32 MB 的图片');
  const urls=[],pages=[];
  try{
    for(const file of files){
      if(!/\.(jpg|jpeg|png|webp|bmp)$/i.test(file.name))throw Error('网页版支持 JPG、PNG、WebP 和 BMP');
      const image=new Image();
      urls.push(URL.createObjectURL(file));image.src=urls.at(-1);await image.decode();
      if(image.naturalWidth*image.naturalHeight>32000000)throw Error('图片尺寸过大，请先缩小');
      pages.push([image.naturalWidth,image.naturalHeight]);
    }
    await openReader({...song,id:'solo'},{id:'image-'+files.map(f=>f.size+'-'+f.lastModified).join('.'),name:song.names[0],urls,local:{pages}},false,false,request,warn);
  }catch(e){urls.forEach(u=>URL.revokeObjectURL(u));throw e}
}
async function session(){
  const data=await api('session');
  active=true;
  guestParts=data.guests;
  by('devicePair').hidden=!guestParts.length;
  by('voice').replaceChildren(...guestParts.map(p=>new Option(p.name,p.id)));
  view('ongoing',data.song.title);
  await openReader(data.song,data.part,mode==='guest'||guestParts.length>0,mode==='desk',request,warn);
}
async function finish(){
  await api('finish','POST','end');
  active=false;
  location.reload();
}
document.addEventListener('readerexit',()=>{
  if(active&&mode==='desk')finish().catch(e=>warn(e.message));
});
by('setup').onsubmit=async e=>{
  e.preventDefault();
  const slots=[...by('parts').children],song=settings(),body=new FormData();
  song.names=slots.map(el=>el.querySelector('.voiceName').value.trim());
  song.ip=by('ip').value;
  if(new Set(song.names).size!==song.names.length)return warn('请使用不同的声部名称');
  by('launch').disabled=true;by('status').textContent='正在准备谱页…';
  try{
    const groups=slots.map(el=>[...el.querySelector('[type=file]').files]);
    if(mode==='static')await localImages(song,groups[0]);
    else{
      body.append('song',JSON.stringify(song));
      groups.forEach((group,i)=>group.forEach(f=>body.append(String(i),f)));
      await api('room','POST',body);await session();
    }
    by('status').textContent='';
  }catch(e){by('status').textContent=e.message}
  finally{by('launch').disabled=false}
};
by('join').onsubmit=async e=>{
  e.preventDefault();
  try{await api('enter','POST',by('code').value.trim());await session()}
  catch(e){by('status').textContent=e.status===403?'入场码已失效或输入有误，请向主持人申请新码。':e.message}
};
function clearCode(){
  generation++;clearInterval(timer);
  by('digits').textContent=by('expiry').textContent='';
  by('matrix').replaceChildren();
}
async function issue(){
  clearCode();const version=generation;
  try{
    const d=await api('issue','POST',by('voice').value);
    if(version!==generation)return;
    const qr=qrcode(0,'M');qr.addData(d.url+'#'+d.code);qr.make();
    by('matrix').innerHTML=qr.createSvgTag({cellSize:5,margin:18,scalable:true});
    by('digits').textContent=d.code;
    by('fingerprint').textContent='SHA-256 '+d.fingerprint;
    const until=Date.now()+120000;
    function tick(){
      const left=Math.ceil((until-Date.now())/1000);
      if(left<=0){clearCode();by('expiry').textContent='已过期，请生成新码';return}
      by('expiry').textContent=d.url+' · 一次有效 · '+left+' 秒';
    }
    tick();timer=setInterval(tick,1000);
  }catch(e){warn(e.message)}
}
by('devicePair').onclick=()=>{by('pair').showModal();issue()};
by('pair').onclose=clearCode;
by('issue').onclick=by('voice').onchange=issue;
by('help').onclick=()=>by('guide').showModal();
document.querySelectorAll('.dismiss').forEach(b=>b.onclick=()=>b.closest('dialog').close());
by('demo').onclick=demo;by('add').onclick=slot;
by('again').onclick=()=>session().catch(e=>warn(e.message));
by('finish').onclick=()=>finish().catch(e=>warn(e.message));
async function init(){
  let env={};
  if(location.protocol!=='file:'&&location.pathname==='/'&&['8765','9473'].includes(location.port)){
    env=await api('info');mode=env.mode;
  }
  if(mode==='guest'){
    by('mode').textContent='乐手入场';
    view('join','加入排练');
    if(/^#\d{10}$/.test(location.hash)){
      by('code').value=location.hash.slice(1);history.replaceState(null,'','/');
    }else{
      try{await session()}catch(e){if(e.status!==401)warn(e.message)}
    }
    return;
  }
  const desk=mode==='desk';
  by('mode').textContent=desk?'主持端 · 本机':'单人练习 · 浏览器版';
  view('setup',desk?'准备排练':'打开你的乐谱');
  by('add').hidden=!desk;
  by('formats').textContent=desk?'每声部可选一份 PDF、MuseScore 文件或多张图片，合计不超过 32 MB。':'支持 JPG、PNG、WebP 和 BMP。图片只在当前浏览器中读取。';
  if(desk){
    for(const [ip,name] of Object.entries(env.networks))by('ip').add(new Option(name+' · '+ip,ip));
    if(!by('ip').length)by('ip').add(new Option('请连接热点后刷新',''));
    if(env.exists){view('ongoing','排练室已创建');return}
  }
  slot();
}
init().catch(e=>{by('status').textContent=e.message});
