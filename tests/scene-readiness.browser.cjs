const {adminStaticRoot,readGitSource} = require('./helpers/source-paths.cjs');
// Offline scene audit: real local backgrounds, isolated builds and mocked APIs.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),base='http://scene-audit.test';
const builds={before:process.env.BLOG_UI_BASELINE,after:process.env.BLOG_UI_BUILD};
assert(builds.after&&fs.existsSync(path.join(builds.after,'index.html')),'Provide a fresh BLOG_UI_BUILD');
const out=path.join(repo,'local-only/scene-readiness');fs.mkdirSync(out,{recursive:true});
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#607d8b"/></svg>';
const oldSources={};
const phase=process.env.BLOG_SCENE_PHASE||(process.env.BLOG_SCENE_DYNAMIC_ONLY?'dynamic':'all');
const runPhase=name=>phase==='all'||phase===name;
function backgroundPaths(page){return page.evaluate(()=>{
 const urls=new Set();
 [document.body,...document.querySelectorAll('.site-bg-layer')].forEach(node=>{
  if(getComputedStyle(node).display==='none')return;
  [null,'::before','::after'].forEach(pseudo=>{
   const style=getComputedStyle(node,pseudo);
   if(style.display==='none'||(pseudo&&['none','normal'].includes(style.content)))return;
   style.backgroundImage.replace(/url\((["']?)(.*?)\1\)/g,(_,quote,url)=>urls.add(new URL(url,location.href).pathname));
  });
 });return [...urls].sort();
});}
async function fixture(browser,{mode='after',width=390,theme='dark',boot=false,reduced=true,slow=true,handoff=false}={}){
 const context=await browser.newContext({viewport:{width,height:900},hasTouch:width<981,isMobile:width<981,colorScheme:theme===null?'dark':'light',reducedMotion:reduced?'reduce':'no-preference'});
 const requests=[],errors=[];let release;
 const gate=new Promise(resolve=>release=resolve);
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());requests.push(u.pathname);
  if(u.origin!==base)return route.fulfill({body:svg,contentType:'image/svg+xml'});
  if(u.pathname.startsWith('/api/'))return route.fulfill({json:u.pathname==='/api/views'?{views:83}:{items:[],messages:[]}});
  if(u.pathname.startsWith('/uploads/admin/background/')){
   if(slow)await gate;
   return route.fulfill({body:fs.readFileSync(path.join(repo,'frontend/site/static',decodeURIComponent(u.pathname))),contentType:u.pathname.endsWith('.webp')?'image/webp':'image/png'});
  }
  if(u.pathname.startsWith('/uploads/'))return route.fulfill({body:svg,contentType:'image/svg+xml'});
  if(mode==='before'&&['/static/resource-readiness.js','/static/document-transition.js'].includes(u.pathname)){
   if(!oldSources[u.pathname])oldSources[u.pathname]=readGitSource('frontend/shared/js/'+path.basename(u.pathname),process.env.BLOG_UI_BASELINE_REF||'HEAD');
   return route.fulfill({body:oldSources[u.pathname],contentType:'application/javascript'});
  }
  const root=path.resolve(u.pathname.startsWith('/static/')?adminStaticRoot(u.pathname):builds[mode]);
  const file=path.resolve(root,decodeURIComponent(u.pathname.replace(/^\/static\//,'/').slice(1))+(u.pathname.endsWith('/')?'index.html':''));
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file))return route.fulfill({status:404,body:''});
  return route.fulfill({body:fs.readFileSync(file),contentType:({'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json'})[path.extname(file)]||'application/octet-stream'});
 });
 await context.addInitScript(({theme,boot,handoff})=>{
  if(theme!==null){
   localStorage.setItem('songline-theme',theme);
   localStorage.setItem('songline-privacy-v1',JSON.stringify({version:1,statistics:false,expires:Date.now()+86400000}));
  }
  if(!boot)sessionStorage.setItem('songline-home-boot-v21.4','1');
  if(handoff)sessionStorage.setItem('songline-document-handoff',JSON.stringify({at:Date.now(),target:location.href,backend:false}));
  window.decodedScenes=new Set();window.sceneEvents=[];
  const decode=HTMLImageElement.prototype.decode;
  HTMLImageElement.prototype.decode=async function(){
   await decode.call(this);
   if(this.src.includes('/uploads/admin/background/')){
    // Prove that download completion alone is not enough to open the curtain.
    await new Promise(resolve=>setTimeout(resolve,100));
    decodedScenes.add(new URL(this.src).pathname);
   }
  };
  window.addEventListener('songline:resources-ready',event=>sceneEvents.push({path:location.pathname,report:event.detail,decoded:[...decodedScenes]}));
 },{theme,boot,handoff});
 const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
 return {context,page,requests,errors,release};
}
async function ready(page,route){
 await page.waitForFunction(route=>location.pathname===route&&SonglineResources.lastReport&&!document.documentElement.classList.contains('is-scene-preparing')&&!document.documentElement.classList.contains('is-booting')&&!document.documentElement.classList.contains('songline-page-transitioning')&&!document.documentElement.classList.contains('document-cover'),route);
}
async function assertScene(page){
 const paths=await backgroundPaths(page);
 assert(paths.length,'Test page must actually use a background');
 const state=await page.evaluate(()=>({decoded:[...decodedScenes],report:SonglineResources.lastReport,state:document.documentElement.dataset.sceneState}));
 assert.equal(state.state,'ready');assert.equal(state.report.sceneReady,true);assert.equal(state.report.scenePending,0);
 for(const image of paths)assert(state.decoded.includes(image),'Scene decoded before reveal: '+image);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'No horizontal overflow');
 return {paths,...state};
}
async function assertMovingCue(page,selector){
 const cue=page.locator(selector);
 const read=()=>cue.evaluate(node=>{
  const style=getComputedStyle(node,'::after');
  return {transform:style.transform,visible:node.checkVisibility({opacityProperty:true,visibilityProperty:true})&&Number(style.opacity)>.9&&style.content!=='none'};
 });
 const a=await read();
 await page.waitForTimeout(200);
 const b=await read();
 assert(a.visible&&b.visible,selector+' has a visible wait cue');
 assert.notEqual(a.transform,b.transform,selector+' keeps moving without progress');
}
async function checkWaitMotion(browser,width,theme){
 const f=await fixture(browser,{width,theme,boot:true,reduced:false}),p=f.page;
 let startBoot,finishSwitch;
 const scripts=new Promise(resolve=>startBoot=resolve),background=new Promise(resolve=>finishSwitch=resolve);
 try{
  await p.route('**/boot-sequence.js*',async route=>{await scripts;await route.fallback();});
  await p.goto(base+'/',{waitUntil:'domcontentloaded'});
  const entry=p.locator('#songline-scene-entry-loader .songline-transition-orbit--primary');
  await entry.waitFor({state:'visible',timeout:2500});
  assert.equal(await entry.evaluate(node=>getComputedStyle(node).animationPlayState),'running');
  startBoot();
  await p.locator('.home-boot-core').waitFor();
  assert.equal(await entry.evaluate(node=>getComputedStyle(node).animationPlayState),'paused');
  await p.waitForTimeout(1500);
  const gathered=()=>p.locator('.home-boot-petal.is-gathered').count();
  const stage=await gathered();
  assert(stage>0&&stage<await p.locator('.home-boot-petal').count());
  await assertMovingCue(p,'.home-boot-core');
  assert.equal(await gathered(),stage,'Waiting cannot advance the petals');
  f.release();await ready(p,'/');await assertScene(p);

  await p.route('**/uploads/admin/background/**',async route=>{await background;await route.fallback();});
  await p.locator('[data-theme-toggle]').click();
  await p.locator('.songline-theme-transition.is-swapping').waitFor();
  await p.waitForTimeout(950);
  await assertMovingCue(p,'.songline-theme-transition-symbol');
  const offset=await p.locator('.songline-theme-transition-icon.is-next svg').evaluate(svg=>{
   const box=svg.getBBox();
   return Math.hypot(box.x+box.width/2-32,box.y+box.height/2-32);
  });
  assert(offset<.1,'The visible outline shares the rotation centre');
  finishSwitch();await p.locator('.songline-theme-transition').waitFor({state:'detached'});
  assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),theme==='light'?'dark':'light');
  // Switching straight back uses the warm background. The arc must already be
  // visible before reveal, and keep rotating as the symbol fades away.
  await p.locator('[data-theme-toggle]').click();
  const frames=await p.locator('.songline-theme-transition-symbol').evaluate(async symbol=>{
   const curtain=symbol.parentElement,frames=[],start=performance.now();
   while(symbol.isConnected&&performance.now()-start<2500){
    const arc=getComputedStyle(symbol,'::after');
    const alpha=Number(arc.opacity)*Number(getComputedStyle(symbol).opacity)*Number(getComputedStyle(curtain).opacity);
    frames.push({alpha,transform:arc.transform,leaving:curtain.classList.contains('is-leaving')});
    await new Promise(requestAnimationFrame);
   }
   return frames;
  });
  assert(frames.some(f=>!f.leaving&&f.alpha>.1&&f.alpha<.7),'Warm switch fades in gradually');
  assert(frames.some(f=>!f.leaving&&f.alpha>.9),'Arc shows even on a cache hit');
  const leaving=frames.filter(f=>f.leaving&&f.alpha>.05&&f.alpha<.95);
  assert(new Set(leaving.map(f=>f.transform)).size>1,'Arc keeps moving during fade-out');
  assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),theme);
  assert.equal(await p.evaluate(()=>document.getAnimations().some(a=>a.animationName==='songlineWaitOrbit')),false);
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.locator('[data-theme-toggle]').click();
  await p.locator('.songline-theme-transition-symbol').waitFor({state:'attached'});
  assert.equal(await p.locator('.songline-theme-transition-symbol').evaluate(node=>getComputedStyle(node,'::after').animationName),'none');
  await p.locator('.songline-theme-transition').waitFor({state:'detached'});
  assert.deepEqual(f.errors,[]);
  console.log('PASS stalled intro, theme alignment, cleanup and reduced motion',width,theme);
 }finally{startBoot();f.release();finishSwitch();await f.context.close();}
}
async function syntheticCases(browser){
 const context=await browser.newContext(),page=await context.newPage();
 let releaseA,releaseB,releaseLate,fail=true;
 const gateA=new Promise(resolve=>releaseA=resolve),gateB=new Promise(resolve=>releaseB=resolve),gateLate=new Promise(resolve=>releaseLate=resolve);
 await page.route('https://scene-delay.test/**',async route=>{
  const url=route.request().url();
  if(url.endsWith('/a.svg'))await gateA;
  if(url.endsWith('/b.svg'))await gateB;
  if(url.endsWith('/late.svg'))await gateLate;
  if(url.endsWith('/error.svg')&&fail)return route.abort();
  return route.fulfill({body:svg,contentType:'image/svg+xml'});
 });
 await page.setContent('<style>body{min-height:100vh;background-image:url(https://scene-delay.test/a.svg)}</style>',{waitUntil:'domcontentloaded'});
 await page.evaluate(()=>{
  const decode=HTMLImageElement.prototype.decode;
  window.sceneDecodeCounts=new Map();
  HTMLImageElement.prototype.decode=function(){
   const url=this.src;
   sceneDecodeCounts.set(url,(sceneDecodeCounts.get(url)||0)+1);
   return decode.call(this);
  };
 });
 await page.addScriptTag({content:fs.readFileSync(path.join(repo,'frontend/shared/js/resource-readiness.js'),'utf8')});
 let result=await page.evaluate(()=>SonglineResources.scene({timeout:40}));
 assert.equal(result.sceneReady,false);assert.equal(result.scenePending,1);assert.equal(result.sceneTimedOut,true);
 assert(await page.getByRole('status').isVisible());
 await page.evaluate(()=>{
  window.dispatchEvent(new Event('songline:page-transition-start'));
  document.body.style.backgroundImage='url(https://scene-delay.test/b.svg)';
 });
 result=await page.evaluate(()=>SonglineResources.scene({timeout:40}));assert.equal(result.scenePending,1);
 releaseA();await page.waitForTimeout(150);
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.sceneState),'pending','Old scene completion cannot mark the new scene ready');
 releaseB();await page.waitForFunction(()=>document.documentElement.dataset.sceneState==='ready');
 assert(!await page.getByRole('status').isVisible(),'Late decoded scene clears pending notice');
 const restored=await page.evaluate(()=>{document.body.style.backgroundImage='url(https://scene-delay.test/a.svg)';return SonglineResources.scene();});
 assert.equal(restored.sceneReady,true);
 // Routing disables the browser HTTP cache, so CSS may request the image
 // again. The readiness layer should still reuse its finished decode.
 assert.equal(await page.evaluate(()=>sceneDecodeCounts.get('https://scene-delay.test/a.svg')),1,'Shared background warm-up survives navigation and is reused');
 await page.evaluate(()=>{document.body.style.backgroundImage='url(https://scene-delay.test/error.svg)';return SonglineResources.scene();});
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.sceneState),'error');
 assert(await page.getByRole('button',{name:'重试',exact:true}).isVisible());
 fail=false;await page.getByRole('button',{name:'重试',exact:true}).click();
 await page.waitForFunction(()=>document.documentElement.dataset.sceneState==='ready');
 assert(!await page.getByRole('status').isVisible());
 await page.evaluate(()=>{
  document.body.style.backgroundImage='url(https://scene-delay.test/late.svg)';
  const timeout=window.setTimeout;
  window.setTimeout=(fn,ms,...args)=>timeout(fn,ms===30000?50:ms,...args);
  window.lateSceneTask=SonglineResources.scene({timeout:100});
  window.setTimeout=timeout;
 });
 await page.evaluate(()=>lateSceneTask);
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.sceneState),'error');
 releaseLate();await page.waitForFunction(()=>document.documentElement.dataset.sceneState==='ready');
 assert(!await page.getByRole('status').isVisible(),'A response after the observation deadline also clears the notice');
 console.log('PASS critical timeout, late recovery, stale scene protection, shared warm-up and explicit retry');
 await context.close();
}
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'}),report=[];
 try{
  if(builds.before&&runPhase('comparison')){
   for(const boot of [false,true]){
    const f=await fixture(browser,{mode:'before',width:1440,boot,reduced:false});
    await f.page.goto(base+'/',{waitUntil:'domcontentloaded'});await f.page.waitForTimeout(3100);
    const state=await f.page.evaluate(()=>({decoded:[...decodedScenes],report:SonglineResources.lastReport,booting:document.documentElement.classList.contains('is-booting')}));
    assert.equal(state.booting,false);assert.equal(state.decoded.length,0);assert(state.report.pending>0);
    report.push({baseline:true,boot,...state});console.log('REPRODUCED old reveal before background, first boot:',boot);
    f.release();await f.context.close();
   }
   const f=await fixture(browser,{mode:'before',width:1440,theme:'light',slow:false});
   await f.page.goto(base+'/friends/',{waitUntil:'domcontentloaded'});await ready(f.page,'/friends/');
   await f.page.evaluate(()=>SonglinePageTransition.navigateLink('/'));
   assert(f.requests.includes('/uploads/admin/background/qiandai-background-black.png'),'Baseline should reproduce the unwanted night-scene download');
   report.push({baseline:true,extraNightBackground:true});console.log('REPRODUCED unused night background on returning from friends');await f.context.close();
  }
  if(builds.before&&runPhase('comparison'))for(const width of [390,1440])for(const theme of ['light','dark'])for(const route of ['/','/posts/','/tools/','/friends/']){
   const geometries=[];
   for(const mode of ['before','after']){
    const f=await fixture(browser,{mode,width,theme,slow:false});
    await f.page.goto(base+route,{waitUntil:'domcontentloaded'});await ready(f.page,route);await f.page.mouse.move(0,0);await f.page.waitForTimeout(250);
    geometries.push(await f.page.evaluate(()=>[...document.querySelectorAll('.site-bg-layer,.site-header,main.container,.songline-terminal-frame,.content-archive,.friends-constellation,.tools-excavation')].map(node=>{const rect=node.getBoundingClientRect();return [node.className,...['x','y','width','height'].map(key=>Math.round(rect[key]*10)/10)];})));
    assert.deepEqual(f.errors,[]);await f.context.close();
   }
   assert.deepEqual(geometries[1],geometries[0],'Stable scene layout unchanged: '+width+' '+theme+' '+route);
  }
  if(runPhase('campus'))for(const theme of ['light','dark']){
   const f=await fixture(browser,{width:390,theme,slow:false,reduced:false}),p=f.page;
   await p.goto(base+'/posts/');await ready(p,'/posts/');
   const epoch=await p.evaluate(()=>performance.timeOrigin);
   for(const route of ['/posts/','/posts/linux-note/','/tags/site-notice/']){
    if(route!=='/posts/'){
     const exit=await p.evaluate(async url=>{
      let state;
      addEventListener('songline:page-transition-start',()=>{
       const frost=document.querySelector('.campus-frost');
       state=[getComputedStyle(frost).display,getComputedStyle(frost.parentElement).backdropFilter];
      },{once:true});
      await SonglinePageTransition.navigateLink(url);
      return state;
     },route);
     assert.equal(exit[0],'none','Do not fix the image inside a moving transition');
     assert.match(exit[1],/blur\(/,'The outgoing page retains its original glass');
     await ready(p,route);
    }
    for(const [width,height] of [[390,844],[390,750],[844,390],[820,1080],[1440,900]]){
     await p.setViewportSize({width,height});
     const sample=await p.locator('.campus-frost').evaluate(el=>{
      const bg=document.querySelector('.site-bg-layer'),image=getComputedStyle(el,'::before');
      return {size:[image.width,image.height],expected:[getComputedStyle(bg).width,getComputedStyle(bg).height],
       sameImage:image.backgroundImage.includes(getComputedStyle(bg,'::before').backgroundImage),
       filter:image.filter,position:image.position,outer:getComputedStyle(el.parentElement).backdropFilter,
       overflow:document.documentElement.scrollWidth>innerWidth+1};
     });
     assert.deepEqual(sample.size,sample.expected,JSON.stringify({route,width,height,sample}));
     assert(sample.sameImage);assert.equal(sample.position,'fixed');assert.equal(sample.outer,'none');
     assert(sample.filter.includes(route==='/posts/linux-note/'?'blur(18px)':'blur(3px)'));
     assert(!sample.overflow);
    }
   }
   await p.evaluate(()=>SonglinePageTransition.navigateLink('/tools/'));
   assert.equal(await p.locator('.campus-frost').count(),0);
   assert.equal(await p.evaluate(()=>performance.timeOrigin),epoch);
   assert.deepEqual(f.errors,[]);
   console.log('PASS campus rotation, resizing and transitions',theme);await f.context.close();
  }
  if(runPhase('preference'))for(const width of [390,1440]){
   // A fresh context deliberately advertises a dark OS appearance. Do not
   // seed a theme on reload, or the test would overwrite the visitor's choice.
   const f=await fixture(browser,{width,theme:null,slow:false,boot:true}),p=f.page;
   async function check(theme,saved){
    const state=await p.evaluate(()=>[document.documentElement.dataset.theme,document.body.classList.contains('dark'),localStorage.getItem('songline-theme')]);
    assert.deepEqual(state,[theme,theme==='dark',saved]);
   }
   async function visit(route,theme,saved){
    await p.evaluate(url=>SonglinePageTransition.navigateLink(url),route);
    await ready(p,route);
    await check(theme,saved);
   }
   await p.goto(base+'/');await ready(p,'/');await check('light',null);
   assert(f.requests.includes('/uploads/admin/background/web-v1/qiandai_background.webp'));
   assert(!f.requests.some(url=>url.endsWith('qiandai-background-black.webp')));
   await p.locator('[data-privacy-choice="necessary"]').click();
   await visit('/friends/','dark',null);
   await visit('/posts/linux-note/','light',null);
   assert(!f.requests.some(url=>url.endsWith('ground-back-black.webp')));
   await p.locator('[data-theme-toggle]').click();
   await p.locator('.songline-theme-transition').waitFor({state:'detached'});
   await check('dark','dark');
   f.requests.length=0;
   await p.reload();await ready(p,'/posts/linux-note/');await check('dark','dark');
   assert(f.requests.some(url=>url.endsWith('ground-back-black.webp')));
   assert(!f.requests.some(url=>url.endsWith('ground-background.webp')));
   await visit('/tools/','dark','dark');
   assert.deepEqual(f.errors,[]);
   report.push({width,firstVisit:true,savedTheme:true});console.log('PASS first visit, night scene and saved theme',width);
   await f.context.close();
  }
  if(runPhase('cold'))for(const width of [390,1440])for(const theme of ['light','dark']){
   for(const route of ['/','/posts/','/posts/linux-note/','/tags/site-notice/','/tools/','/tools/random-number/','/tools/markdown-previewer/','/friends/','/friends/memories/']){
    const f=await fixture(browser,{width,theme});
    await f.page.goto(base+route,{waitUntil:'domcontentloaded'});await f.page.evaluate(()=>SonglinePageModules.ready(document));
    // On representative pages wait longer than the former secondary-media budget.
    await f.page.waitForTimeout(['/','/posts/','/tools/'].includes(route)?1450:100);
    assert(await f.page.evaluate(()=>document.documentElement.classList.contains('is-scene-preparing')),'Cold direct entry remains covered: '+route);
    assert.equal(await f.page.evaluate(()=>decodedScenes.size),0);
    const expected=await backgroundPaths(f.page);
    const preloads=await f.page.locator('[data-scene-preload]').evaluateAll(nodes=>nodes.map(node=>new URL(node.href).pathname).sort());
    assert.deepEqual(preloads,expected,'Preload only the actual selected scene');
    assert.deepEqual([...new Set(f.requests.filter(url=>url.includes('/uploads/admin/background/')))].sort(),expected,'Do not fetch hidden or opposite-theme backgrounds');
    f.release();await ready(f.page,route);const state=await assertScene(f.page);
    assert(!await f.page.locator('.songline-scene-status:visible').count());assert.deepEqual(f.errors,[]);
    if(route==='/')await f.page.screenshot({path:path.join(out,`home-${width}-${theme}.png`)});
    report.push({width,theme,route,...state});console.log('PASS cold scene',width,theme,route);await f.context.close();
   }
  }
  if(runPhase('motion'))for(const width of [390,1440])for(const theme of ['light','dark'])await checkWaitMotion(browser,width,theme);
  if(runPhase('entry'))for(const width of [390,1440]){
   const f=await fixture(browser,{width,theme:'dark',boot:true,reduced:false});
   await f.page.goto(base+'/',{waitUntil:'domcontentloaded'});await f.page.waitForTimeout(3100);
   assert(await f.page.evaluate(()=>document.documentElement.classList.contains('is-booting')),'First boot does not finish while the background is pending');
   f.release();await ready(f.page,'/');await assertScene(f.page);assert.deepEqual(f.errors,[]);
   console.log('PASS first boot waits for scene',width);await f.context.close();
  }
  if(runPhase('entry'))for(const reduced of [false,true]){
   const f=await fixture(browser,{width:390,theme:'light',handoff:true,reduced});
   await f.page.goto(base+'/posts/',{waitUntil:'domcontentloaded'});await f.page.waitForTimeout(1450);
   assert(await f.page.evaluate(()=>document.documentElement.classList.contains('is-scene-preparing')||document.documentElement.classList.contains('document-arriving')));
   if(!reduced)assert(await f.page.evaluate(()=>{
    const cover=getComputedStyle(document.documentElement,'::after');
    return parseFloat(cover.width)>=innerWidth&&parseFloat(cover.height)>=innerHeight;
   }),'Document handoff cover must not inherit entry-spinner dimensions');
   f.release();await ready(f.page,'/posts/');await assertScene(f.page);assert.deepEqual(f.errors,[]);
   console.log('PASS document handoff waits for scene, reduced:',reduced);await f.context.close();
  }
  // A new page/target theme must wait; cached scenes should need no cold delay.
  if(runPhase('dynamic'))for(const width of [390,1440]){
   const f=await fixture(browser,{width,theme:'light',slow:false,reduced:false});
   await f.page.goto(base+'/friends/',{waitUntil:'domcontentloaded'});await ready(f.page,'/friends/');
   for(let cycle=0;cycle<2;cycle++)for(const route of ['/','/posts/','/tools/','/tools/random-number/','/friends/memories/','/friends/']){
    await f.page.mouse.move(0,0);
    const start=Date.now();await f.page.evaluate(route=>SonglinePageTransition.navigateLink(route),route);await ready(f.page,route);await assertScene(f.page);
    assert.equal(await f.page.locator('[data-site-map]').count(),1);
    if(route==='/')assert(!f.requests.includes('/uploads/admin/background/web-v1/qiandai-background-black.webp'),'Leaving friends restores the target theme before requesting its background');
    if(cycle)assert(Date.now()-start<2200,'Warm navigation should not gain a fixed scene delay');
   }
   // Block only the next theme's home image, not the already loaded night sky.
   await f.page.evaluate(()=>SonglinePageTransition.navigateLink('/'));
   let releaseTheme;const themeGate=new Promise(resolve=>releaseTheme=resolve);
   await f.page.route('**/qiandai-background-black.webp',async route=>{await themeGate;return route.fulfill({body:fs.readFileSync(path.join(repo,'frontend/site/static/uploads/admin/background/web-v1/qiandai-background-black.webp')),contentType:'image/webp'});});
   await f.page.locator('[data-theme-toggle]').click();await f.page.waitForTimeout(1500);
   assert(await f.page.locator('.songline-theme-transition').count());
   assert(!await f.page.locator('.songline-theme-transition').evaluate(node=>node.classList.contains('is-leaving')),'Theme curtain cannot leave on the old fixed timer');
   releaseTheme();await f.page.locator('.songline-theme-transition').waitFor({state:'detached'});await assertScene(f.page);
   assert.equal(await f.page.evaluate(()=>document.documentElement.dataset.theme),'dark');assert.deepEqual(f.errors,[]);
   report.push({width,navigation:true,themeSwitch:true});console.log('PASS round trip, warm navigation and delayed theme switch',width);await f.context.close();
  }
  if(runPhase('synthetic')||phase==='dynamic')await syntheticCases(browser);
 }finally{fs.writeFileSync(path.join(out,phase==='all'?'report.json':phase+'-report.json'),JSON.stringify(report,null,2));await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
