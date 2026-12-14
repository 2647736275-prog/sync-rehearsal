'use strict';
async function openReader(song,part,group,admin,request,announce){
  const $=id=>document.getElementById(id), pages=$('pages'), paper=$('paper');
  const mobile=matchMedia('(pointer:coarse), (max-height:540px)').matches;
  const host=group&&admin, guest=group&&!admin;
  const base='/'+song.id, file='/parts/'+part.id;
  const json=part.local?null:await fetch('/api/scores'+file+'/music',{cache:'no-store'});
  if(json&&!json.ok)throw Error('无法取得分谱，请刷新后再试');
  const music=part.local||await json.json(), points=music.points||[], notes=music.notes||[];
  const meter=song.meter,total=meter*song.bars;
  const pagesList=music.pages.map(([w,h],i)=>{
    const box=document.createElement('div'),img=new Image();
    box.className='page';img.width=w;img.height=h;img.alt='第 '+(i+1)+' 页';
    img.src=part.urls?.[i]||'/api/scores'+file+'/page/'+i;
    box.append(img);return box;
  });
  pages.replaceChildren(...pagesList);
  const pointer=document.createElement('span');pointer.id='pointer';
  $('catalog').hidden=true;$('reader').hidden=false;
  $('reader').classList.remove('focus');
  $('caption').textContent=song.title+' · '+part.name;
  $('speed').value=song.bpm;$('count').value=song.count_in;$('bar').value=1;$('bar').max=song.bars;
  $('synthLabel').hidden=!notes.length;$('synth').checked=false;
  $('clicks').checked=!guest;$('zoom').value=mobile&&innerHeight<=510&&innerWidth>innerHeight?'two':'auto';
  pages.style.width='100%';paper.scrollTo(0,0);
  $('end').hidden=!host;$('seek').hidden=$('stop').hidden=guest;
  $('bar').disabled=guest;
  $('start').textContent=group?(host?'开始主持':mobile?'准备并全屏':'准备'):'开始';
  $('start').disabled=true;$('start').hidden=false;
  $('sync').textContent='载入谱页…';
  $('options').hidden=innerWidth<760;
  $('focus').textContent='全屏';
  $('lights').replaceChildren(...Array.from({length:meter},()=>document.createElement('i')));
  const clock=()=>performance.timeOrigin/1000+performance.now()/1000;
  let state={beat:0,playing:false,bpm:song.bpm,count:song.count_in,at:0,revision:-1};
  let offset=0, best=Infinity, last=clock(), closed=false, joined=false, ready=false, pending=false;
  let frame,pollTimer,audio,bus,scheduled=0,noteIndex=0,stopAt=null,paint=true,heartbeat,wake;
  function now(){return clock()+offset}
  function timeline(){
    if(!state.playing)return state.beat;
    return Math.min(total,state.beat+Math.max(0,now()-state.at)*state.bpm/60);
  }
  function entryBeat(){return state.playing?(state.entry||0):state.beat}
  function current(){return Math.max(entryBeat(),timeline())}
  let countTick=0;
  function clearSound(){if(bus){bus.disconnect();bus=null}}
  function resetSound(){
    clearSound();
    if(audio){bus=audio.createGain();bus.connect(audio.destination)}
    countTick=Math.max(-state.count*meter,Math.ceil(timeline()-entryBeat()-.001));
    scheduled=Math.ceil(current()-.001);
    noteIndex=0;
    while(noteIndex<notes.length&&notes[noteIndex][0]<current()-.01)noteIndex++;
  }
  async function unlock(){
    try{
      if(!audio)audio=new(window.AudioContext||window.webkitAudioContext)();
      await audio.resume();
      if(!bus)resetSound();
    }catch{announce('声音不可用，已保留视觉拍点')}
    if(navigator.wakeLock&&!wake)navigator.wakeLock.request('screen').then(w=>{if(closed)w.release();else wake=w}).catch(()=>{});
  }
  function clickAt(when,accent){
    if(!bus||when<audio.currentTime-.04)return;
    const osc=audio.createOscillator(),gain=audio.createGain(),t=Math.max(when,audio.currentTime);
    osc.frequency.value=accent?1760:1175;
    gain.gain.setValueAtTime(.001,t);
    gain.gain.exponentialRampToValueAtTime(.36,t+.0015);
    gain.gain.exponentialRampToValueAtTime(.001,t+.056);
    osc.connect(gain).connect(bus);
    osc.start(t);osc.stop(t+.06);
  }
  function tone(when,freq,duration,level){
    if(when<audio.currentTime-.04||!bus)return;
    const o=audio.createOscillator(),g=audio.createGain();
    o.frequency.value=freq;o.connect(g).connect(bus);
    g.gain.setValueAtTime(.0001,when);
    g.gain.exponentialRampToValueAtTime(level,when+.004);
    g.gain.exponentialRampToValueAtTime(.0001,when+duration);
    o.start(when);o.stop(when+duration+.01);
  }
  function schedule(){
    if(joined&&state.playing&&clock()-last>3){
      $('sync').textContent='正在重连';
      apply({...state,beat:current(),playing:false,revision:-1});
    }
    if(!audio||!state.playing||audio.state!=='running')return;
    const sec=60/state.bpm;
    const origin=audio.currentTime+state.at-now()-state.beat*sec;
    const horizon=Math.min(total,(audio.currentTime+.13-origin)/sec);
    // Count-in uses its own beat grid even when paused between beats.
    while(countTick<0&&entryBeat()+countTick<horizon){
      if($('clicks').checked)clickAt(origin+(entryBeat()+countTick)*sec,countTick%meter===0);
      countTick++;
    }
    scheduled=Math.max(scheduled,Math.floor(current()));
    while(scheduled<horizon){
      if($('clicks').checked)clickAt(origin+scheduled*sec,scheduled%meter===0);
      scheduled++;
    }
    while(noteIndex<notes.length&&notes[noteIndex][0]<horizon){
      const [b,n,d,velocity]=notes[noteIndex++];
      if($('synth').checked)tone(origin+b*sec,440*Math.pow(2,(n-69)/12),Math.min(3,Math.max(.09,d*sec)),velocity*.0008);
    }
  }
  let lines=[], starts=[], span=0, twoRows=0;
  const storageKey='score-rows:'+part.id;
  function setLayout(){
    const zoom=$('zoom').value;
    pages.style.paddingBottom=lines.length?'0px':'46vh';
    const fit=zoom==='two'?twoRows:span;
    pages.style.width=zoom==='auto'||zoom==='two' ?
      (fit ? Math.min(paper.clientWidth,paper.clientHeight/fit)+'px':'100%') : Number(zoom)*100+'%';
  }
  function prepareLines(){
    // Positions are in page widths, so zoom and device rotation keep the same bar.
    let offset=0;
    for(const [p,box] of pagesList.entries()){
      const img=box.firstChild;
      const {rows,top,bottom}=scanStaff(img);
      const a=points.length?0:top, b=points.length?img.naturalHeight:bottom;
      const w=img.naturalWidth;
      box.style.aspectRatio=w+'/'+(b-a);
      img.style.transform='translateY(-'+100*a/img.naturalHeight+'%)';
      for(const r of rows)lines.push({...r,p,y:(r.y-a)/w,absolute:offset+(r.y-a)/w,height:r.height/w});
      offset+=(b-a)/w;
    }
    if(!lines.length)return;
    if(!points.length&&pagesList.some((_,p)=>!lines.some(r=>r.p===p))){
      // Never skip a page when a scan is too faint to detect its staves.
      lines=[];
      return;
    }
    for(let i=0;i<lines.length;i++){
      const a=lines[i],b=lines[Math.min(i+2,lines.length-1)];
      const next=lines[i+1]||a;
      twoRows=Math.max(twoRows,(next.absolute-a.absolute)*1.15+2.5*Math.max(a.height,next.height));
      span=Math.max(span,(b.absolute-a.absolute)*1.23+2.55*Math.max(a.height,b.height));
    }
    if(points.length)return;
    const sum=lines.reduce((s,r)=>s+r.bars,0);
    let n=0;
    const automatic=lines.map(r=>{const start=Math.round(n*song.bars/sum)+1;n+=r.bars;return start});
    starts=automatic;
    const valid=v=>Array.isArray(v)&&v.length===lines.length&&v[0]===1&&v.every((x,i)=>Number.isInteger(x)&&x<=song.bars&&(!i||x>v[i-1]));
    try{
      const saved=JSON.parse(localStorage.getItem(storageKey));
      if(valid(saved))starts=saved;
    }catch{}
    $('align').hidden=false;
    $('align').onclick=()=>{
      const raw=prompt('按顺序输入每行的起始小节号，共 '+lines.length+' 行。用逗号分隔，留空恢复自动识别。仅保存在本设备。',starts.join(', '));
      if(raw===null)return;
      if(!raw.trim()){
        try{localStorage.removeItem(storageKey)}catch{}
        starts=automatic;
      }else{
        const v=raw.trim().split(/[,，、\s]+/).map(Number);
        if(!valid(v))return announce('请从 1 开始，按递增顺序填写每一行的起始小节。');
        starts=v;
        try{localStorage.setItem(storageKey,JSON.stringify(v))}catch{}
      }
      refresh();
    };
  }
  $('align').hidden=true;
  // The camera follows the musical clock. Pausing freezes the curve at the same
  // point for every player, even if the devices paint at different frame rates.
  let stops=[];
  function planScroll(){
    stops=[];
    const height=paper.clientHeight, max=Math.max(0,pages.offsetHeight-height);
    function add(beat,y){
      const target=Math.min(max,Math.max(0,y));
      if(stops.length&&stops.at(-1).beat===beat)stops.pop();
      if(!stops.length||Math.abs(stops.at(-1).y-target)>1)stops.push({beat,y:target});
    }
    if(points.length){
      const geometry=pagesList.map(box=>[box.offsetTop,box.offsetHeight]);
      for(const [beat,p,,dy] of points){
        const [top,h]=geometry[p];
        add(beat,top+dy*h-height*.32);
      }
    }else if(lines.length){
      const w=pagesList[0].offsetWidth;
      lines.forEach((row,i)=>{
        let y=row.absolute*w-height*.45;
        if($('zoom').value==='two'){
          y=row.absolute*w-height*.29;
        }
        if($('zoom').value==='auto'&&lines.length>=3){
          const first=Math.max(0,Math.min(i-1,lines.length-3));
          const a=lines[first],b=lines[first+2];
          const upper=(a.absolute-1.15*a.height)*w;
          const lower=(b.absolute+1.36*b.height)*w-height;
          y=Math.min(upper,Math.max(lower,y));
        }
        add((starts[i]-1)*meter,(i||$('zoom').value==='two')?y:0);
      });
    }
  }
  function scrollAt(t){
    if(!stops.length)return Math.max(0,pages.offsetHeight-paper.clientHeight)*Math.max(0,t)/total;
    let l=0,r=stops.length;
    while(l+1<r){const m=(l+r)>>1;if(stops[m].beat<=t)l=m;else r=m}
    // A typical change takes 1.25 seconds. Short rows share the available time.
    for(let i=Math.max(1,l);i<=Math.min(l+1,stops.length-1);i++){
      const a=stops[i-1],b=stops[i];
      const half=Math.min(state.bpm*1.25/120,(b.beat-a.beat)/2,((stops[i+1]?.beat??total)-b.beat)/2);
      if(half<=0||Math.abs(t-b.beat)>half)continue;
      const u=(t-b.beat+half)/(2*half);
      return a.y+(b.y-a.y)*u*u*u*(10+u*(6*u-15));
    }
    return stops[l].y;
  }
  function position(t){
    if(points.length){
      let l=0,r=points.length;
      while(l+1<r){const m=(l+r)>>1;if(points[m][0]<=t)l=m;else r=m}
      const [,p,x,dy]=points[l], box=pagesList[p];
      if(box!==pointer.parentNode)box.append(pointer);
      pointer.style.left=x*100+'%';pointer.style.top=dy*100+'%';
      const left=box.offsetLeft+x*box.offsetWidth;
      if(left>paper.scrollLeft+paper.clientWidth*.94||left<paper.scrollLeft+18)
        paper.scrollLeft=Math.max(0,left-paper.clientWidth*.24);
    }else if(lines.length){
      const bar=1+Math.max(0,t)/meter;
      let i=0;
      while(i+1<lines.length&&starts[i+1]<=bar)i++;
      const row=lines[i],box=pagesList[row.p],w=box.offsetWidth;
      if(box!==pointer.parentNode)box.append(pointer);
      pointer.className='row-mark';
      pointer.style.top=row.y*w+'px';pointer.style.height=row.height*w+'px';
    }
    paper.scrollTop=scrollAt(t);
  }
  function buttons(){
    const running=state.playing&&current()<total;
    $('speed').disabled=$('count').disabled=guest||running;
    $('end').hidden=!host||!joined;
    $('stop').disabled=$('seek').disabled=group&&!joined;
    $('start').disabled=pending||!ready;
    $('start').hidden=guest&&joined;
    $('start').textContent=group&&!joined?(host?'开始主持':mobile?'准备并全屏':'准备'):running?'暂停':current()>=total?'重新开始':state.beat?'继续':'开始';
  }
  function draw(){
    if(closed)return;
    if(stopAt&&now()>=stopAt.at){const next=stopAt;stopAt=null;apply(next);return}
    const raw=timeline(),t=Math.max(entryBeat(),raw), waiting=state.playing&&now()<state.at;
    const count=raw<entryBeat(),b=Math.floor(count?raw-entryBeat():t);
    if(!paint&&!state.playing)return;
    paint=false;
    const done=t>=total;
    reader.classList.toggle('counting',count||waiting);
    $('prelude').hidden=!count&&!waiting;
    $('prelude').textContent=waiting?'即将开始':'预备 · '+(Math.floor((b+state.count*meter)/meter)+1)+' / '+state.count+' 小节';
    $('progress').textContent=done?'演奏结束':count?'还剩 '+(-b)+' 拍':'第 '+(Math.floor(b/meter)+1)+' / '+song.bars+' 小节';
    Array.from($('lights').children).forEach((light,i)=>light.classList.toggle('on',!waiting&&!done&&i===((b%meter)+meter)%meter));
    position(t);
    if(done&&state.playing){state={...state,playing:false,beat:total};buttons()}
    if(state.playing)frame=requestAnimationFrame(draw);
  }
  function refresh(){
    setLayout();planScroll();cancelAnimationFrame(frame);paint=true;draw();
  }
  function apply(s){
    state=s;stopAt=null;
    $('speed').value=s.bpm;$('count').value=s.count;
    resetSound();buttons();refresh();
  }
  function receive(s){
    last=clock();
    if(!s.active){
      $('sync').textContent='等候主持人';
      if(host||state.revision>=0){
        joined=false;apply({beat:0,at:0,playing:false,bpm:song.bpm,count:song.count_in,revision:-1});
        $('sync').textContent='排练已结束';
      }
      return;
    }
    $('sync').textContent=host?'已连接 '+s.online.length+' 人':'跟随主持';
    if(s.revision<=state.revision||s.revision===stopAt?.revision)return;
    if(!s.playing&&state.playing&&s.at>now())stopAt=s;
    else apply(s);
  }
  async function poll(){
    if(!joined||closed)return;
    const before=clock(), abort=new AbortController();
    const previousRevision=state.revision;
    const timeout=setTimeout(()=>abort.abort(),1700);
    try{
      const s=await request(base+'/state','GET',undefined,abort.signal);
      if(closed||!joined||previousRevision!==state.revision)return;
      const lag=clock()-before;
      if(lag<best+.003){offset=s.now-before-lag/2;best=lag}
      best+=.00015;
      receive(s);
    }catch{
      $('sync').textContent='正在重连';
      if(clock()-last>2.5&&state.playing)apply({...state,beat:current(),playing:false,revision:-1});
    }finally{
      clearTimeout(timeout);
      if(joined&&!closed)pollTimer=setTimeout(poll,host?650:220);
    }
  }
  async function command(action,beat=0){
    if(pending||closed)return;
    if(action!=="close"&&(!$('speed').reportValidity()||!$('count').reportValidity()))return;
    pending=true;buttons();
    try{
      await unlock();
      if(guest){
        last=clock();joined=true;buttons();poll();return;
      }
      const bpm=action==='close'?song.bpm:Number($('speed').value),count=action==='close'?0:Number($('count').value);
      if(host){
        const before=clock();
        const s=await request(base+'/control','POST',{action,bpm,count,beat,revision:action==='open'?null:state.revision});
        if(action==='close'){leave();return}
        if(action==='open'){offset=s.now-(before+clock())/2;joined=true;poll()}
        receive(s);
      }else{
        const playing=action==='play'||action==='resume';
        const entry=action==='resume'?current():0;
        if(playing)beat=entry-meter*count;
        if(action==='pause')beat=current();
        apply({beat,entry,bpm,count,at:now()+.075,playing,revision:0});
      }
    }catch(e){announce(e.message)}finally{pending=false;buttons()}
  }
  function leave(){
    closed=true;
    part.urls?.forEach(u=>URL.revokeObjectURL(u));
    document.dispatchEvent(new Event('readerexit'));
    clearInterval(heartbeat);clearTimeout(pollTimer);cancelAnimationFrame(frame);
    clearSound();audio?.close();wake?.release();
    exitFocus();
    document.removeEventListener('fullscreenchange',onFullscreen);
    document.removeEventListener('webkitfullscreenchange',onFullscreen);
    paper.removeEventListener('click',toggleTools);
    window.removeEventListener('resize',resizeReader);
    document.removeEventListener('visibilitychange',visibility);
    pages.replaceChildren();$('reader').hidden=true;$('catalog').hidden=false;
  }
  function visibility(){
    if(!document.hidden){wake=null;refresh();return}
    if(!group&&state.playing)apply({...state,beat:current(),playing:false});
  }
  $('back').onclick=()=>{
    if(host&&joined){if(confirm('离开将结束本场排练，确认结束？'))command('close')}
    else leave();
  };
  $('end').onclick=()=>command('close');
  $('start').onclick=()=>{
    if(guest&&!joined&&mobile&&!reader.classList.contains('focus'))enterFocus();
    command(group&&!joined?'open':state.playing?'pause':state.beat&&state.beat<total?'resume':'play');
  };
  $('stop').onclick=()=>command('seek');
  $('seek').onclick=()=>{if($('bar').reportValidity())command('seek',Math.max(0,Number($('bar').value)-1)*meter)};
  const reader=$('reader');
  let toolTimer;
  const fullElement=()=>document.fullscreenElement||document.webkitFullscreenElement;
  function showTools(){
    clearTimeout(toolTimer);
    reader.classList.add('tools-visible');
    toolTimer=setTimeout(()=>reader.classList.remove('tools-visible'),2600);
  }
  function toggleTools(){
    if(!reader.classList.contains('focus'))return;
    if(reader.classList.contains('tools-visible'))reader.classList.remove('tools-visible');
    else showTools();
  }
  function resetFocus(){
    clearTimeout(toolTimer);
    reader.classList.remove('focus','tools-visible');
    $('focus').textContent='全屏';
    if(!closed)refresh();
  }
  function exitFocus(){
    resetFocus();
    if(fullElement()===reader){
      const exit=document.exitFullscreen||document.webkitExitFullscreen;
      if(exit)Promise.resolve(exit.call(document)).catch(()=>{});
    }
  }
  function onFullscreen(){
    if(fullElement()===reader)refresh();
    else resetFocus();
  }
  function enterFocus(){
    reader.classList.add('focus');
    $('focus').textContent='退出全屏';
    showTools();
    refresh();
    const request=reader.requestFullscreen||reader.webkitRequestFullscreen;
    if(!request){$('focus').textContent='退出专注';return}
    try{
      Promise.resolve(request.call(reader,{navigationUI:'hide'})).catch(()=>{
        if(reader.classList.contains('focus'))$('focus').textContent='退出专注';
      });
    }catch{$('focus').textContent='退出专注'}
  }
  paper.addEventListener('click',toggleTools);
  document.addEventListener('fullscreenchange',onFullscreen);
  document.addEventListener('webkitfullscreenchange',onFullscreen);
  $('settings').onclick=()=>{
    const inFocus=reader.classList.contains('focus');
    exitFocus();$('options').hidden=inFocus?false:!$('options').hidden;refresh();
  };
  $('focus').onclick=()=>reader.classList.contains('focus')?exitFocus():enterFocus();
  let zoomChosen=false;
  $('zoom').onchange=()=>{zoomChosen=true;refresh()};
  function resizeReader(){
    if(mobile&&!zoomChosen)$('zoom').value=innerHeight<=510&&innerWidth>innerHeight?'two':'auto';
    refresh();
  }
  $('synth').onchange=$('clicks').onchange=()=>{unlock();resetSound()};
  window.addEventListener('resize',resizeReader);
  document.addEventListener('visibilitychange',visibility);
  buttons();refresh();
  try{
    await Promise.all(pagesList.map(box=>box.firstChild.decode()));
    if(closed)return;
    try{prepareLines()}catch{lines=[];span=0}
    ready=true;buttons();refresh();
    $('sync').textContent=group?'谱页就绪':'单人练习';
    heartbeat=setInterval(schedule,30);
  }catch{if(!closed)announce('谱页未能全部加载，请返回重试。')}
}


// Detect evenly spaced five-line staves and six-line TAB. Keep the original image intact.
function scanStaff(img){
  const canvas=document.createElement('canvas'),w=canvas.width=img.naturalWidth,h=canvas.height=img.naturalHeight;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(img,0,0);
  const pixels=ctx.getImageData(0,0,w,h).data;
  canvas.width=canvas.height=0;
  const ink=new Uint32Array(h);
  let first=h,last=0;
  for(let y=0,k=0;y<h;y++){
    let count=0;
    for(let x=0;x<w;x++,k+=4)if(pixels[k+1]<195)count++;
    ink[y]=count;
    if(count>=Math.max(2,w*.002)){first=Math.min(first,y);last=y}
  }
  const pad=Math.round(.024*w);
  const top=first<last?Math.max(0,first-pad):0,bottom=first<last?Math.min(h,last+pad+1):h;
  function detect(threshold){
    const peaks=[], rows=[];
    for(let y=0;y<h;y++){
      if(ink[y]<threshold)continue;
      const start=y;
      while(ink[y+1]>=threshold)y++;
      peaks.push(Math.floor((start+y)/2));
    }
    for(let i=0;i+4<peaks.length;i++){
      const a=peaks[i], gap=peaks[i+1]-a;
      if(gap<Math.max(3,w*.002)||gap>w*.08)continue;
      let j=i+1;
      while(j+1<peaks.length&&j-i<5&&Math.abs(peaks[j+1]-peaks[j]-gap)<=Math.max(1,gap*.13))j++;
      if(j-i<4)continue;
      const b=peaks[j];
      let bars=0,prev=-Infinity;
      for(let x=0;x<w;x++){
        let dark=0;
        for(let y=a;y<=b;y++)if(pixels[4*(y*w+x)+1]<195)dark++;
        if(dark<(b-a+1)*.94)continue;
        if(x>w*.075&&x-prev>gap*3)bars++;
        prev=x;
      }
      rows.push({y:(a+b)/2,height:b-a,bars:Math.max(1,bars)});
      i=j;
    }
    return rows;
  }
  let rows=detect(.4*w);
  if(!rows.length)rows=detect(.065*w);
  return {rows,top,bottom};
}
