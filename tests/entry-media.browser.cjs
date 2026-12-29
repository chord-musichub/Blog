// Use the isolated Hugo fixture from prepare-interaction-build.cjs.
const assert = require('node:assert/strict');
const {fixture, ready, launch} = require('./helpers/interaction-fixture.cjs');
const source = process.env.BLOG_INTERACTION_BUILD;
assert(source, 'Provide BLOG_INTERACTION_BUILD with public/ and frontend/');

async function checkArchive(f, path, mode){
  const {page, origin, requests} = f;
  // The announcement and article fixtures share one default cover URL.
  await f.cdp.send('Network.clearBrowserCache');
  requests.length = 0;
  await ready(page, origin, path);
  if(mode === 'projects') await page.locator('[data-archive-mode="projects"]').click();
  if(mode === 'articles' && path === '/posts/') await page.locator('#archiveArticles [data-archive-page="2"]').click();
  const urls = await page.locator('img[data-archive-cover]').evaluateAll(images=>images.map(img=>img.dataset.archiveCover));
  const covers = () => requests.filter(r=>urls.includes(r.url)).map(r=>r.url);
  assert.deepEqual(covers(), [], 'Closed panels and page changes must not fetch covers');
  const record = page.locator(`[data-archive-panel="${mode}"] [data-archive-record]:not([hidden]):has(img[data-archive-cover])`).first();
  const url = await record.locator('img[data-archive-cover]').getAttribute('data-archive-cover');
  await record.locator('[data-archive-trigger]').click();
  await page.waitForFunction(()=>document.querySelector('.archive-record.is-open img[data-image-state="ready"]')?.naturalWidth > 0);
  assert.deepEqual(covers(), [url]);
  assert.equal(await page.locator('[data-archive-drawer] img[src]').count(), 1);
}

async function checkSecondary(f, path, folder, size){
  const {page, origin} = f;
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  const pattern = `**/uploads/admin/${folder}/**`;
  await page.route(pattern, async route=>{await gate; await route.continue();});
  try{
    await page.goto(origin + path, {waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.SonglineResources?.lastReport && !document.documentElement.classList.contains('is-scene-preparing'));
    const report = await page.evaluate(()=>SonglineResources.lastReport);
    assert(report.sceneReady && !report.timedOut && report.secondaryPending > 0, JSON.stringify(report));
  }finally{release();}
  await page.waitForFunction(()=>[...document.querySelectorAll('img[data-scene-secondary]')].some(img=>img.dataset.imageState==='ready' && img.naturalWidth>0));
  const img = page.locator('img[data-scene-secondary][data-image-state="ready"]').first();
  assert.equal(await img.evaluate(el=>new URL(el.currentSrc).searchParams.get('preview')), size);
  if(folder === 'memories'){
    assert(await page.locator('[data-memory-card] img[data-image-src]:not([src])').count()>0, 'Distant months should stay unloaded');
    const card = page.locator('[data-memory-card]').last();
    await card.locator('[data-memory-open]').click();
    assert.equal(await page.locator('[data-memory-lightbox-image]').getAttribute('src'), await card.getAttribute('data-memory-image'));
  }
  await page.unroute(pattern);
}

async function checkOverlap(f){
  const {page, origin, requests} = f;
  await page.addInitScript(()=>sessionStorage.removeItem('songline-home-boot-v21.4'));
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  await page.route('**/js/page-modules.js*',async route=>{await gate; await route.continue();},{times:1});
  await page.goto(origin+'/',{waitUntil:'commit'});
  try{
    await page.waitForSelector('.home-boot-sequence',{state:'attached',timeout:3500});
    assert(await page.evaluate(()=>!window.SonglinePageModules && document.documentElement.classList.contains('is-boot-preparing')));
  }finally{release();}
  await page.waitForSelector('.home-boot-sequence',{state:'detached'});
  assert(await page.evaluate(()=>SonglineResources.lastReport.sceneReady));
  await ready(page,origin,'/tools/');
  await f.cdp.send('Network.clearBrowserCache');
  requests.length=0;
  const result = await page.evaluate(async()=>{
    const selector='link[as="image"][data-songline-transition-preload]';
    let hint;
    addEventListener('songline:page-swap',()=>{hint=document.querySelector(selector)?.href;},{once:true});
    await SonglinePageTransition.navigateLink('/posts/linux-note/');
    const cover=document.querySelector('.article-heading__cover img');
    return {hint,src:cover.currentSrc,loaded:cover.naturalWidth>0,leaked:!!document.querySelector(selector)};
  });
  assert(result.loaded && !result.leaked && result.hint===result.src,JSON.stringify(result));
  assert.equal(requests.filter(r=>origin+r.url===result.src).length,1);
}

async function checkFallbacks(browser, origin){
  const plain = await browser.newContext({javaScriptEnabled:false});
  try{
    const page = await plain.newPage();
    await page.goto(origin+'/tags/site-notice/');
    const visible = page.locator('.archive-record__cover img:visible');
    assert.equal(await visible.count(),1);
    assert(await visible.first().evaluate(img=>img.naturalWidth>0));
  }finally{await plain.close();}
  const retina = await browser.newContext({deviceScaleFactor:2,viewport:{width:1440,height:900}});
  try{
    const page = await retina.newPage();
    page.setDefaultTimeout(7000);
    for(const [path,size] of [['/friends/','320'],['/friends/memories/','640']]){
      await ready(page,origin,path);
      const img = page.locator('img[data-scene-secondary][data-image-state="ready"]').first();
      assert.equal(await img.evaluate(el=>new URL(el.currentSrc).searchParams.get('preview')),size);
    }
  }finally{await retina.close();}
}

(async()=>{
  const browser=await launch();
  try{
    for(const width of [390,1440]){
      const f=await fixture(browser,source,{width,theme:'light'});
      try{
        f.page.setDefaultTimeout(7000);
        await checkArchive(f,'/posts/','articles');
        await checkArchive(f,'/posts/','projects');
        await checkArchive(f,'/tags/site-notice/','articles');
        await checkSecondary(f,'/friends/','friends','160');
        await checkSecondary(f,'/friends/memories/','memories','320');
        await checkOverlap(f);
        if(width===1440) await checkFallbacks(browser,f.origin);
        assert.deepEqual(f.errors,[]);
        console.log('PASS deferred covers, secondary images, original lightbox, intro and navigation overlap',width);
      }finally{await f.close();}
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
