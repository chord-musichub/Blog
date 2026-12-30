// Use the read-only TestCreatorCenterVisualPreview through the same-origin fixture.
const {launch,fixture,ready}=require('./helpers/interaction-fixture.cjs');
const assert=require('node:assert/strict');
const wav=Buffer.alloc(44+8000*2*90);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(wav.length-44,40);
async function check(browser,width,direct=false){
 const f=await fixture(browser,process.env.BLOG_INTERACTION_BUILD,{width,reduced:width<981,adminOrigin:process.env.BLOG_MUSIC_ADMIN||'http://127.0.0.1:8091'});
 const {page,origin}=f;
 page.setDefaultTimeout(6500);
 page.on('console',m=>{if(m.type()==='warning')console.log(m.text().slice(0,190));});
 page.on('pageerror',console.log);
 const activate=selector=>page.locator(selector).first().click();
 const checkAudio=async()=>{
   const state=await page.evaluate(()=>{
     const audio=window.originalAudio;
     if(!audio) return 'document reloaded';
     if(!audio.isConnected || audio!==document.querySelector('[data-home-music-audio]') || document.querySelectorAll('[data-home-music-audio]').length!==1) return 'audio replaced';
     if(audio.paused||window.disruptions.length) return window.disruptions.join(',')||'paused';
     if(audio.currentTime <= window.savedTime) return 'clock stopped';
     window.savedTime=audio.currentTime;
     return '';
   });
   assert.equal(state,'',page.url()+' '+state);
 };
 const at=async path=>{
   await page.waitForURL(origin+path);
   await page.waitForFunction(()=>!document.documentElement.matches('.document-cover,.songline-page-transitioning') && (!document.documentElement.dataset.adminTheme || document.body.classList.contains('has-admin-client-nav') || document.body.matches('.auth-page')));
   await page.waitForTimeout(130);
   await checkAudio();
 };
 const adminLink=async (selector,path)=>{
   if(width<701) await activate('.rail-toggle');
   await activate('.creator-rail '+selector);await at(path);
 };
 try{
   if(direct){await page.goto(origin+'/write/');await activate('#headerMusicToggle');}
   else await ready(page,origin+'/','');
   await page.locator('[data-home-music-file]').setInputFiles({name:'continuity.wav',mimeType:'audio/wav',buffer:wav});
   await activate('[data-home-music-toggle]');
   await page.waitForFunction(()=>document.querySelector('[data-home-music-audio]').currentTime>.2);
   await page.evaluate(()=>{
     window.originalAudio=document.querySelector('[data-home-music-audio]');
     window.savedTime=originalAudio.currentTime;
     window.disruptions=[];
     for(const name of ['emptied','pause','seeking','abort','waiting']) originalAudio.addEventListener(name,()=>disruptions.push(name));
   });
   if(direct) await activate('#headerMusicToggle');
   else if(width===390){
     // Exercise the login boundary with a synthetic redirect and no live credentials.
     await page.route(origin+'/write/',route=>route.fulfill({status:303,headers:{location:'/write/login'}}),{times:1});
     let submissions=0;
     await page.route(origin+'/write/login',route=>{
       if(route.request().method()!=='POST') return route.continue();
       submissions++;
       assert.equal(new URLSearchParams(route.request().postData()).get('username'),'fixture');
       return route.fulfill({status:303,headers:{location:'/write/'}});
     });
     await activate('.header-submit-link');await at('/write/login');
     await page.locator('input[name="username"]').fill('fixture');
     await page.locator('input[name="password"]').fill('local-only');
     await activate('.login-submit');await at('/write/');
     assert.equal(submissions,1);
   }else{await activate('.header-submit-link');await at('/write/');}
   await adminLink('[data-cc-page="account"]','/write/account');
   await activate('#headerMusicToggle');
   assert.equal(await page.locator('#headerMusic [data-home-music-title]').textContent(),'continuity');
   assert(await page.locator('#headerMusic [data-home-music-seek]').isVisible());
   await activate('#headerMusicToggle');
   if(direct){
     // A slow read should not stall a newer destination or disturb the audio.
     let release;
     const gate=new Promise(resolve=>{release=resolve;});
     await page.route(origin+'/write/articles/new?slow=1',async route=>{
       await gate;
       await route.abort().catch(()=>{});
     });
     try{
       const started=page.waitForRequest(origin+'/write/articles/new?slow=1');
       await page.evaluate(()=>SonglineDocumentTransition.visit(new URL('/write/articles/new?slow=1',location.href)));
       await started;
       await adminLink('[data-cc-page="media"]','/write/admin/media');
       assert.equal(await page.locator('[data-admin-client-nav][data-loading]').count(),0);
       await page.goBack();await at('/write/account');
     }finally{release();}
   }
   await adminLink('[data-cc-page="media"]','/write/admin/media');
   await page.goBack();await at('/write/account');
   await page.goForward();await at('/write/admin/media');
   if(direct){
     // A hidden input named "action" must not replace the form URL.
     let categoryPosts=0;
     await page.route(origin+'/write/admin/media',route=>{
       if(route.request().method()!=='POST') return route.continue();
       categoryPosts++;
       assert.equal(new URLSearchParams(route.request().postData()).get('action'),'categorize');
       return route.fulfill({status:303,headers:{location:'/write/admin/media?msg=saved'}});
     });
     await activate('.media-manage');
     await activate('.media-category-form [type=submit]');
     await at('/write/admin/media?msg=saved');
     assert.equal(categoryPosts,1);
   }
   await adminLink('.rail-publish','/write/articles/new');
   await page.locator('#md').fill('unsaved draft');
   const back=page.waitForEvent('dialog').then(async d=>{assert.equal(d.type(),'confirm');await d.dismiss();});
   await page.evaluate(()=>history.back());await back;await at('/write/articles/new');
   assert.equal(await page.locator('#md').inputValue(),'unsaved draft');
   const dialog=page.waitForEvent('dialog').then(async d=>{assert.equal(d.type(),'confirm');await d.dismiss();});
   await activate('.admin-client-brand');await dialog;
   assert.equal(await page.locator('#md').inputValue(),'unsaved draft');
   page.once('dialog',d=>d.accept());
   await activate('.admin-client-brand');await at('/write/');
   if(!direct){
     await adminLink('[data-cc-page="reviews"]','/write/admin#reviews');
     assert(await page.locator('#reviews').isVisible());
     await activate('.admin-client-home');await at('/');
     await activate('.header-submit-link');await at('/write/');
     await page.goBack();await at('/');
     await page.goForward();await at('/write/');
     await activate('.admin-client-home');await at('/');
     await page.evaluate(()=>SonglinePageTransition.navigateLink('/posts/'));
     await at('/posts/');
   }
   assert.deepEqual(f.errors,[]);
   console.log('PASS uninterrupted music',width,direct?'direct creator':'public round trip');
 }finally{await f.close();}
}
(async()=>{
 const browser=await launch();
 try{await check(browser,390);await check(browser,1440);await check(browser,1440,true);}
 finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
