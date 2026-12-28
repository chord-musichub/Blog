const {offlineSite} = require('./helpers/offline-site.cjs');
// Offline real-player audit. Files and requests remain inside this test context.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const repo=path.resolve(__dirname,'..'),base='http://home-player.test';
const builds={after:path.resolve(process.env.BLOG_UI_BUILD||'')};
if(process.env.BLOG_UI_BASELINE)builds.before=path.resolve(process.env.BLOG_UI_BASELINE);
for(const build of Object.values(builds))assert(fs.existsSync(path.join(build,'index.html')),'Provide a Hugo build');
const out=path.join(repo,'local-only/multi-cleanup-2026-10-08');fs.mkdirSync(out,{recursive:true});

const results=[];
async function fixture(browser,build,width){
 const context=await browser.newContext({viewport:{width,height:900},hasTouch:width<981,isMobile:width<981,reducedMotion:'reduce'});
 await context.route('**/*', offlineSite({base, build}));
 await context.addInitScript(()=>{
  localStorage.setItem('songline-theme','dark');sessionStorage.setItem('songline-home-boot-v21.4','1');
  localStorage.setItem('songline-privacy-v1',JSON.stringify({version:1,statistics:false,expires:Date.now()+86400000}));
  window.homeAudit={barWrites:0,samples:0,urls:new Set(),contexts:[]};
  const read=AnalyserNode.prototype.getByteFrequencyData;
  AnalyserNode.prototype.getByteFrequencyData=function(buffer){homeAudit.samples++;return read.call(this,buffer);};
  const set=CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty=function(key,...args){if(key==='--bar-scale')homeAudit.barWrites++;return set.call(this,key,...args);};
  const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
  URL.createObjectURL=function(blob){const url=create.call(this,blob);homeAudit.urls.add(url);return url;};
  URL.revokeObjectURL=function(url){homeAudit.urls.delete(url);return revoke.call(this,url);};
  const Context=window.AudioContext;
  if(Context)window.AudioContext=class extends Context{constructor(...args){super(...args);homeAudit.contexts.push(this);}};
  let hidden=false;Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
  window.homeAuditHidden=value=>{hidden=value;document.dispatchEvent(new Event('visibilitychange'));};
 });
 const page=await context.newPage(),errors=[],metadataRequests=[];
 page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{if(new URL(request.url()).pathname==='/js/tools/audio-metadata.js')metadataRequests.push(request.url());});
 await page.goto(base+'/');await page.evaluate(()=>SonglinePageModules.ready(document));
 return {context,page,errors,metadataRequests};
}
// Playback must start on the tap even if Web Audio cannot start. Use a
// non-silent calibration tone and an independent meter on the decoded track.
async function mobilePlayback(browser, build, mode){
 const {context,page,errors}=await fixture(browser,build,390);
 try{
  await context.addInitScript(mode=>{
   const Context=window.AudioContext, capture=HTMLMediaElement.prototype.captureStream;
   window.measureTrack=async audio=>{
    const stream=capture.call(audio), meter=new Context();
    try{
     const input=meter.createMediaStreamSource(stream), analyser=meter.createAnalyser();
     input.connect(analyser);
     await meter.resume();
     const samples=new Float32Array(analyser.fftSize);
     for(let i=0;i<60;i++){
      await new Promise(resolve=>requestAnimationFrame(resolve));
      analyser.getFloatTimeDomainData(samples);
      if(samples.some(v=>Math.abs(v)>.01))return true;
     }
     return false;
    }finally{
     stream.getTracks().forEach(t=>t.stop());
     await meter.close();
    }
   };
   window.routedAudio=0;
   window.AudioContext=class extends Context{
    get state(){return 'suspended';}
    resume(){return new Promise(()=>{});}
    createMediaElementSource(audio){window.routedAudio++;return super.createMediaElementSource(audio);}
   };
   if(mode==='unsupported')HTMLMediaElement.prototype.captureStream=undefined;
  },mode);
  await page.reload();
  await page.waitForSelector('[data-home-music-ready="1"]');
  const wav=Buffer.alloc(44+16000*10);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
  for(let i=0;i<(wav.length-44)/2;i++)wav.writeInt16LE(Math.round(6000*Math.sin(i*Math.PI/8)),44+2*i);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.locator('[data-home-music-source-toggle]').tap()]);
  await picker.setFiles({name:'signal.wav',mimeType:'audio/wav',buffer:wav});
  const toggle=page.locator('[data-home-music-toggle]'),audio=page.locator('[data-home-music-audio]');
  await toggle.tap();
  await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').currentTime>.15,null,{timeout:4000});
  assert.equal(await page.evaluate(()=>routedAudio),0,'The analyser cannot take over the audio output');
  assert(await audio.evaluate(a=>!a.paused&&!a.muted&&a.volume>.8&&measureTrack(a)),'Decoded audio must contain a signal');
  await page.locator('[data-home-music-volume]').tap();
  assert(await audio.evaluate(a=>a.muted));
  await page.locator('[data-home-music-volume]').tap();
  assert(await audio.evaluate(a=>!a.muted&&a.volume>.8));
  await toggle.tap();
  assert(await audio.evaluate(a=>a.paused));
  await toggle.tap();
  await page.waitForFunction(()=>!document.querySelector('[data-home-music-audio]').paused);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile playback, decoded signal, mute and resume:',mode);
 }finally{await context.close();}
}
async function spectrumSamples(page){
 return page.evaluate(async()=>{
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  // Let IntersectionObserver deliver the new bounds before counting frames.
  await frame();await frame();
  const start=homeAudit.samples;
  for(let i=0;i<20;i++)await frame();
  if(document.querySelector('[data-home-music-audio]').paused)throw new Error('Hiding the spectrum stopped playback');
  return homeAudit.samples-start;
 });
}
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.BLOG_BROWSER_PATH?{executablePath:process.env.BLOG_BROWSER_PATH}:{channel:'msedge'}),args:['--mute-audio']});
 try{
  for(const mode of ['suspended','unsupported'])await mobilePlayback(browser,builds.after,mode);
  for(const width of [1440,390])for(const [mode,build] of Object.entries(builds)){
   const {context,page,errors,metadataRequests}=await fixture(browser,build,width);
   if(mode==='after')assert.equal(metadataRequests.length,0,'Opening the homepage does not need the audio parser');
   await page.locator('[data-home-music-folder]').evaluate(input=>{
    const wav=new Uint8Array(44+8000*2*60),view=new DataView(wav.buffer),text=(offset,value)=>[...value].forEach((c,i)=>wav[offset+i]=c.charCodeAt(0));
    text(0,'RIFF');view.setUint32(4,wav.length-8,true);text(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,8000,true);view.setUint32(28,16000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,wav.length-44,true);
    const files=new DataTransfer();for(let i=0;i<30;i++)files.items.add(new File([wav],'track-'+String(i).padStart(3,'0')+'.wav',{type:'audio/wav'}));
    input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));
   });
   await page.waitForFunction(()=>document.querySelector('[data-home-music-playlist-list]').children.length===30);
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').readyState>=2);
   await page.waitForFunction(()=>typeof window.SonglineAudioMetadata?.read==='function');
   assert.equal(metadataRequests.length,1);
   await page.locator('[data-home-music-list-toggle]').click();
   if(mode==='after'){
    const playlist=page.locator('[data-home-music-playlist]');
    assert(await playlist.isVisible());
    assert.equal(await playlist.evaluate(el=>getComputedStyle(el).backdropFilter),'none','The playlist does not re-filter the terminal');
   }
   await page.evaluate(()=>{homeAudit.rows=[...document.querySelector('[data-home-music-playlist-list]').children];homeAudit.replacements=0;homeAudit.observer=new MutationObserver(entries=>homeAudit.replacements+=entries.length);homeAudit.observer.observe(document.querySelector('[data-home-music-playlist-list]'),{childList:true});});
   for(const index of [1,3,17,0]){
    await page.locator('[data-home-music-playlist-list] button span').nth(index).click();
    await page.waitForFunction(index=>document.querySelector('[data-home-music-title]').textContent==='track-'+String(index).padStart(3,'0'),index);
    await page.waitForFunction(()=>!document.querySelector('[data-home-music-audio]').paused);
    await page.waitForTimeout(80);
   }
   const retained=await page.evaluate(()=>homeAudit.rows.every((node,i)=>node===document.querySelector('[data-home-music-playlist-list]').children[i]));
   const focus=await page.locator('[data-home-music-playlist-list] button').first().evaluate(node=>node===document.activeElement);
   const replacements=await page.evaluate(()=>homeAudit.replacements);
   await page.waitForTimeout(180);await page.evaluate(()=>homeAudit.barWrites=0);await page.waitForTimeout(300);
   const repeatedBarWrites=await page.evaluate(()=>homeAudit.barWrites);
   await page.evaluate(()=>{homeAuditHidden(true);homeAudit.barWrites=0;});await page.waitForTimeout(200);
   const hiddenBarWrites=await page.evaluate(()=>homeAudit.barWrites);
   assert.equal(await page.locator('[data-home-music-audio]').evaluate(node=>node.paused),false,'Background optimization does not stop playback');
   await page.evaluate(()=>homeAuditHidden(false));
   await page.locator('[data-home-music-next]').click();await page.waitForFunction(()=>document.querySelector('[data-home-music-title]').textContent==='track-001');
   const bars=page.locator('[data-home-music-bars]');
   await bars.scrollIntoViewIfNeeded();
   const visibleSamples=await spectrumSamples(page);
   await page.locator('[data-home-panel-goto]').click();
   assert.equal(await bars.evaluate(node=>node.closest('[data-home-panel]')?.dataset.homePanelState),'message');
   const coveredSamples=await spectrumSamples(page);
   await page.locator('[data-home-panel-return]').click();
   let offscreenSamples;
   if(width===390){
    await page.setViewportSize({width,height:420});
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    assert(await bars.evaluate(el=>el.getBoundingClientRect().top>innerHeight),'Spectrum is below the mobile viewport');
    offscreenSamples=await spectrumSamples(page);
   }
   await bars.scrollIntoViewIfNeeded();
   const restoredSamples=await spectrumSamples(page);
   const stats={mode,width,retained,focus,replacements,repeatedBarWrites,hiddenBarWrites,visibleSamples,coveredSamples,offscreenSamples,restoredSamples};
   if(mode==='after'){
    assert.equal(visibleSamples,20);assert.equal(coveredSamples,0,'A hidden system panel must not sample audio');
    if(width===390)assert.equal(offscreenSamples,0,'An offscreen spectrum must not sample audio');
    assert.equal(restoredSamples,20,'A visible spectrum resumes one frame chain');
   }
   if(mode==='after'){assert(retained);assert(focus);assert.equal(replacements,0);assert.equal(repeatedBarWrites,0);assert.equal(hiddenBarWrites,0);}
   await page.evaluate(()=>{homeAudit.observer.disconnect();homeAudit.rows=[];});
   await page.evaluate(()=>SonglinePageTransition.navigateLink('/posts/'));
   await page.waitForFunction(()=>location.pathname==='/posts/'&&!document.documentElement.classList.contains('songline-page-transitioning'));
   if(mode==='after'){
    assert.equal(await page.evaluate(()=>homeAudit.urls.size),1,'Keep only the current song across navigation');
    assert.equal(await spectrumSamples(page),0,'The header never runs the homepage spectrum');
    await page.evaluate(()=>window.__songlineHomeMusicPlayer.destroy());
   }
   assert.equal(await page.evaluate(()=>homeAudit.urls.size),0);
   assert.equal(await page.evaluate(()=>homeAudit.contexts.filter(ctx=>ctx.state!=='closed').length),0);
   assert.deepEqual(errors,[]);results.push(stats);console.log('PASS',JSON.stringify(stats));await context.close();
  }
 }finally{fs.writeFileSync(path.join(out,'home-player-report.json'),JSON.stringify(results,null,2));await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
