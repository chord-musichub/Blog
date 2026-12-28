const {launch,fixture,ready}=require('./helpers/interaction-fixture.cjs');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const build=process.env.BLOG_INTERACTION_BUILD;
// Silent local WAV: no external music, uploads or user file-system access.
const wav=Buffer.alloc(44+8000*2*30);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);

async function check(browser,width){
 const f=await fixture(browser,build,{width,reduced:true,theme:width===390?'dark':'light'});
 const {page,origin}=f;
 page.setDefaultTimeout(5500);
 const header=page.locator('[data-header-music-toggle]');
 const button=page.locator('[data-home-music-toggle]');
 const audio=page.locator('[data-home-music-audio]');
 const activate=locator=>width<981?locator.tap():locator.click();
 const navigate=async path=>{
   await page.evaluate(href=>SonglinePageTransition.navigateLink(href),origin+path);
   assert.equal(new URL(page.url()).pathname,path);
 };
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'songline-music-'));
 const files=['first','second'].map(name=>({name:name+'.wav',mimeType:'audio/wav',buffer:wav}));
 try{
   await page.addInitScript(()=>{
     const create=URL.createObjectURL,revoke=URL.revokeObjectURL;
     window.activeMusicURLs=new Set();
     URL.createObjectURL=function(blob){const url=create.call(this,blob);activeMusicURLs.add(url);return url;};
     URL.revokeObjectURL=function(url){activeMusicURLs.delete(url);return revoke.call(this,url);};
   });
   await ready(page,origin+'/','');
   assert.equal(await header.isVisible(),false);
   // Real picker files can be path-backed even after an IndexedDB clone.
   const paths=files.map(file=>{
     const name=path.join(temp,file.name);
     fs.writeFileSync(name,file.buffer);
     return name;
   });
   await page.locator('[data-home-music-file]').setInputFiles(paths);
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').readyState>=2);
   await activate(button);
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').currentTime>.25);
   const before=await audio.evaluate(a=>{
     window.originalMusic=a;window.musicPauses=0;a.addEventListener('pause',()=>musicPauses++);
     return a.currentTime;
   });
   await navigate('/posts/');
   assert(await audio.evaluate((a,time)=>a===originalMusic&&!a.paused&&a.currentTime>time&&!musicPauses&&!a.disableRemotePlayback,before),'no restart or pause');
   const map=await page.locator('[data-site-map-toggle]').boundingBox();
   assert(map.x+map.width<=(await header.boundingBox()).x,'music does not cover the map');
   await activate(header);
   const previous=page.locator('[data-home-music-previous]');
   assert(await previous.evaluate(el=>getComputedStyle(el).color===getComputedStyle(el.querySelector('svg')).color),'icons use the panel foreground');
   await activate(page.locator('[data-home-music-volume]'));
   assert(await audio.evaluate(a=>a.muted));
   await navigate('/posts/linux-note/');
   assert(await audio.evaluate(a=>a===originalMusic && a.muted && !a.paused && !musicPauses));
   await activate(header);
   await activate(page.locator('[data-home-music-volume]'));
   await activate(page.locator('[data-home-music-next]'));
   await page.waitForFunction(()=>document.querySelector('[data-home-music-title]').textContent==='second');
   await activate(page.locator('[data-home-music-list-toggle]'));
   assert.equal(await page.locator('[data-home-track-index]').count(),2);
   if(process.env.BLOG_MUSIC_OUT) await page.screenshot({path:process.env.BLOG_MUSIC_OUT+'/header-'+width+'.png',clip:{x:Math.max(0,width-480),y:0,width:Math.min(width,480),height:425}});
   await page.keyboard.press('Escape');
   assert.equal(await header.getAttribute('aria-expanded'),'true');
   await page.keyboard.press('Escape');
   assert.equal(await header.getAttribute('aria-expanded'),'false');
   await activate(header);
   await activate(button);
   await page.waitForFunction(()=>originalMusic.paused);
   await navigate('/friends/');
   assert(await audio.evaluate(a=>a===originalMusic&&a.paused));
   assert.equal(await header.getAttribute('aria-expanded'),'false');
   await activate(header);await activate(button);
   await page.waitForFunction(()=>!originalMusic.paused);
   await navigate('/tools/audio-visualizer/');
   assert(await audio.evaluate(a=>a.paused),'studio owns its own audio');
   assert.equal(await header.isVisible(),false);
   await navigate('/');
   await page.waitForFunction(()=>!originalMusic.paused);
   assert.equal(await page.locator('[data-home-music-title]').textContent(),'second');
   assert.equal(await page.evaluate(()=>activeMusicURLs.size),1);
   await activate(button);
   await page.waitForFunction(()=>originalMusic.paused);
   await navigate('/tools/audio-visualizer/');
   await navigate('/posts/');
   assert(await audio.evaluate(a=>a.paused),'do not resume manually paused music');
   // Reload a non-home route, then resume in a single gesture.
   await page.locator('[data-home-music-saving]').waitFor({state:'hidden'});
   await page.locator('[data-home-music-volume-input]').evaluate(el=>{
     el.value='57';el.dispatchEvent(new Event('input'));
   });
   await audio.evaluate(a=>{a.currentTime=12.5;});
   await page.waitForFunction(()=>!originalMusic.seeking);
   for(const file of paths) fs.renameSync(file,file+'.moved');
   await page.reload();
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]')?.currentTime>=12.4);
   assert(await audio.evaluate(a=>a.paused && a.currentTime<13),'restore without autoplay');
   assert.equal(await page.locator('[data-home-music-volume-input]').inputValue(),'57');
   assert.equal(await page.locator('[data-home-music-title]').textContent(),'second');
   assert.equal(await page.locator('[data-home-track-index]').count(),2);
   await activate(header);
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').currentTime>12.7);
   assert(await audio.evaluate(a=>!a.paused));
   await navigate('/');
   await page.reload();
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]')?.currentTime>=12.7);
   assert(await audio.evaluate(a=>a.paused),'a playing tab still reloads paused');
   assert(await page.locator('[data-home-music-resume]').isVisible());
   await activate(button);
   await page.waitForFunction(()=>!document.querySelector('[data-home-music-audio]').paused);
   await activate(page.locator('[data-home-music-list-toggle]'));
   await activate(page.locator('[data-home-music-clear]'));
   assert.equal(await page.evaluate(()=>activeMusicURLs.size),0);
   await ready(page,origin+'/','posts/');
   assert.equal(await audio.count(),0,'visits without saved music defer audio initialization');
   assert.equal(await page.evaluate(async()=>{
     const db=await new Promise(resolve=>{const open=indexedDB.open('songline-home-music');open.onsuccess=()=>resolve(open.result);});
     const count=db.transaction('sources').objectStore('sources').count('playlist-v1');
     db.close();
     return new Promise(resolve=>{count.onsuccess=()=>resolve(count.result);});
   }),0,'clearing must also delete the files when navigating immediately');
   await activate(header);
   await page.waitForFunction(()=>document.querySelector('[data-home-music-ready]'));
   assert.equal(await page.locator('[data-home-track-index]').count(),0);
   await page.locator('[data-home-music-file]').setInputFiles(files);
   await activate(button);
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').currentTime>.15);
   await navigate('/');
   assert.equal(await audio.count(),1);
   assert(await audio.evaluate(a=>!a.paused));
   assert.deepEqual(f.errors,[]);
   console.log('PASS persistent music',width);
 }finally{await f.close();fs.rmSync(temp,{recursive:true,force:true});}
}
(async()=>{
 const browser=await launch();
 try{for(const width of [390,1440,320]) await check(browser,width);}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
