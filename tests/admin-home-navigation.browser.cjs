// Run against the opt-in, read-only TestCreatorCenterVisualPreview fixture.
// CREATOR_CENTER_PREVIEW=1 go test ./internal/server -run TestCreatorCenterVisualPreview -timeout 10m
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.ADMIN_UI_URL||'http://127.0.0.1:8091';

(async()=>{
 const browser=await chromium.launch(process.env.BLOG_BROWSER_PATH ? {executablePath:process.env.BLOG_BROWSER_PATH} : {channel:'msedge',headless:true});
 try{
  for(const width of [320,390,700,1440])for(const theme of ['light','dark'])for(const role of ['owner','admin','user']){
   const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
   await context.addInitScript(theme=>localStorage.setItem('songline-theme',theme),theme);
   const page=await context.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(error.message));
   const routes=width===390&&theme==='dark'&&role==='owner'
    ? ['/write/','/write/articles/new','/write/admin/media','/write/admin/site','/write/compose/projects','/write/compose/memories','/write/account']
    : ['/write/account'];
   for(const route of routes){
    const response=await page.goto(base+route+'?role='+role);
    assert.equal(response.status(),200);
    const home=page.locator('.admin-client-nav .admin-client-home');
    assert.equal(await home.count(),1);assert(await home.isVisible());
    assert.equal(await home.getAttribute('href'),'/');
    assert.equal(await home.getAttribute('aria-label'),'返回网站主页');
    assert.notEqual(await home.getAttribute('data-document-transition'),null);
    const geometry=await page.locator('.admin-client-nav').evaluate(header=>{
     const elements=[...header.children].filter(el=>getComputedStyle(el).display!=='none');
     const controls=[...header.querySelectorAll('.admin-client-actions>*')].filter(el=>el.getClientRects().length>0);
     const boxes=[...elements,...controls].map(el=>el.getBoundingClientRect());
     return {inside:boxes.every(b=>b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=header.getBoundingClientRect().bottom),
      overlaps:elements.some((el,i)=>i>0&&el.getBoundingClientRect().left<elements[i-1].getBoundingClientRect().right),
      controlsOverlap:controls.some((el,i)=>i>0&&el.getBoundingClientRect().left<controls[i-1].getBoundingClientRect().right),
      overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert.deepEqual(geometry,{inside:true,overlaps:false,controlsOverlap:false,overflow:false},JSON.stringify({width,theme,role,route,geometry}));
    const background=await home.evaluate(el=>getComputedStyle(el).backgroundColor);
    await home.hover();assert.notEqual(await home.evaluate(el=>getComputedStyle(el).backgroundColor),background);
    await home.focus();assert.equal(await home.evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
   }
   await page.goto(base+'/write/?role='+role);
   assert.equal(await page.locator('.dashboard-metrics,.eyebrow,.rail-label').count(),0);
   if(theme==='light' && role==='owner'){
    const toggle=page.locator('.rail-toggle');
    await toggle.click();
    if(width<=700){
     assert(await page.locator('main').evaluate(el=>el.inert));
     await page.keyboard.press('Escape');
     assert(!await page.locator('main').evaluate(el=>el.inert));
     assert(await toggle.evaluate(el=>document.activeElement===el));
    }else{
     assert.equal(await toggle.getAttribute('aria-expanded'),'false');
     await page.reload();
     assert((await page.locator('.creator-rail').boundingBox()).width<100);
     assert.equal(await page.locator('[data-cc-page="theme"]').getAttribute('title'),'外观主题');
     await toggle.click();
    }
    await page.locator('.account-menu summary').click();
    assert(await page.locator('.admin-client-logout').isVisible());
    await page.keyboard.press('Escape');
    assert(!await page.locator('.admin-client-logout').isVisible());
    await page.keyboard.press('/');
    assert(await page.locator('[data-manuscript-search]').evaluate(el=>document.activeElement===el));
   }
   if(role==='admin'){
    const links=page.locator('.dashboard-shortcuts a');
    const sections=['reviews','messages','users','password-requests'];
    assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(a=>a.hash.slice(1))),sections);
    await page.goto(base+'/write/admin?role=admin#reviews');
    for(const section of sections){
     await page.evaluate(id=>{location.hash=id;},section);
     await page.locator('#'+section+' h1').waitFor({state:'visible'});
     assert.equal(await page.locator('main h1:visible').count(),1);
    }
    if(theme==='light'){
     await page.goto(base+'/write/admin?role=admin&section=users');
     assert(await page.locator('#users').isVisible());
     await page.locator('#users input[type=search]').fill('no such user');
     assert.equal(await page.locator('#users [data-search-row]:visible').count(),0);
     await page.locator('#users input[type=search]').fill('guest_writer');
     assert.equal(await page.locator('#users [data-search-row]:visible details').count(),1);
     await page.evaluate(()=>{location.hash='password-requests';});
     await page.locator('#password-requests input[type=search]').fill('guest_writer');
     assert.equal(await page.locator('#password-requests [data-search-row]:visible').count(),1);
     await page.evaluate(()=>{location.hash='reviews';});
     await page.locator('#reviews [data-status-filter=pending]').click();
     await page.locator('#reviews input[type=search]').fill('demo_creator');
     assert.equal(await page.locator('#reviews [data-manuscript-status]:visible').count(),3);
     await page.locator('#reviews input[type=search]').fill('创作记录 03');
     assert.equal(await page.locator('#reviews [data-manuscript-status]:visible').count(),1);
    }
   }else{
    const visible=page.locator('[data-manuscript-status]:visible');
    assert.deepEqual(await page.locator('[data-status-filter] [data-stat]').allTextContents(),['12','3','3','3','3']);
    assert.equal(await visible.count(),8);
    await page.locator('[data-list-next]').click();
    assert.equal(await visible.count(),4);
    await page.locator('[data-status-filter="rejected"]').click();
    assert.equal(await visible.count(),3);
    assert.equal(await page.locator('[data-list-pagination]').isVisible(),false);
    await page.locator('[data-manuscript-search]').fill('missing title');
    assert(await page.locator('[data-manuscript-empty]').isVisible());
    await page.locator('[data-manuscript-search]').fill('');
    await page.locator('[data-status-filter="all"]').click();
    assert.equal(await visible.count(),8);
    assert.equal(await page.locator('[data-list-page]').textContent(),'1 / 2');
    if(role==='owner' && theme==='light'){
     await page.locator('[data-manuscript-search]').fill('灵感');
     await page.locator('[data-list-next]').click();
     await page.route('**/write/articles/*/edit',route=>route.fulfill({status:302,headers:{location:'/write/articles/new'}}));
     await page.locator('.dashboard-article-row__main:visible').first().click();
     await page.locator('.editor-heading .admin-back-icon').click();
     await page.waitForURL('**/write/#manuscripts');
     assert.equal(await page.locator('[data-list-page]').textContent(),'2 / 2');
     assert.equal(await page.locator('[data-manuscript-search]').inputValue(),'灵感');
     await page.goto(base+'/write/compose/memories?role=owner');
     await page.locator('[data-manuscript-search]').fill('2026-08');
     assert.equal(await page.locator('.creator-saved-row:visible').count(),1);
     await page.locator('.creator-saved-row:visible summary').click();
     assert.deepEqual(await page.locator('.creator-saved-row:visible input[name=index]').evaluateAll(nodes=>nodes.map(el=>el.value)),['1','1']);
    }
    await page.goto(base+'/write/settings?role='+role);
    assert.equal(await page.locator('main nav a').count(),role==='owner'?4:1);
    assert.equal(await page.locator('.settings-sidebar').count(),0);
   }
   assert.deepEqual(errors,[]);await context.close();
   console.log('PASS top-bar home/navigation layout',width,theme,role);
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
