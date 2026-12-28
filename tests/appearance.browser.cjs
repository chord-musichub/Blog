// Run with the creator center's local read-only fixture. Never send test files to a real library.
const assert = require('node:assert/strict');
const {launch}=require('./helpers/interaction-fixture.cjs');

async function check(browser,width,dark){
  const page=await browser.newPage({viewport:{width,height:900},hasTouch:width<=980});
  const requests=[],errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(dark=>{
    localStorage.setItem('songline-theme',dark?'dark':'light');
    localStorage.setItem('songline-language',dark?'en':'zh');
  },dark);
  await page.route('**/*',route=>{
    const request=route.request(), url=new URL(request.url());
    if(url.hostname!=='127.0.0.1') return route.abort();
    if(request.method()!=='GET'){
      if(url.pathname==='/write/admin/media'&&url.searchParams.get('library')==='admin'&&url.searchParams.get('action')==='cover-upload'){
        const data=request.postDataBuffer().toString();
        if(!data.includes('backgrounds')) errors.push('Expected background library');
        return route.fulfill({json:{ok:true,path:'/uploads/admin/backgrounds/test.png'}});
      }
      return route.abort();
    }
    if(url.pathname.startsWith('/uploads/admin/background'))requests.push(url.pathname+url.search);
    if(url.pathname.endsWith('/test.png'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="96" height="60"/>'});
    return route.continue();
  });
  try {
    await page.goto('http://127.0.0.1:8091/write/admin/theme');
    await page.locator('.reading-paper').waitFor({timeout:3500});
    assert.equal(await page.locator('.settings-sidebar a.active').getAttribute('href'),'/write/admin/theme');
    const size=()=>page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]);
    const initial=await size();
    assert.equal(initial[0],width);
    assert.deepEqual(requests,[]);
    const style=()=>page.locator('.reading-paper').evaluate(node=>{
      const s=getComputedStyle(node);
      return [s.fontSize,s.lineHeight,s.getPropertyValue('--sample-accent')];
    });
    await page.selectOption('[name=body_font_size]','20px');
    await page.selectOption('[name=line_height]','2');
    await page.locator('[name=reader_tone][value=iris]').check();
    assert.deepEqual(await style(),['20px','40px',dark?'#ceaff0':'#70558b']);
    await page.locator('[data-preview-night]').click();
    await page.selectOption('[name=mobile_font_size]','19px');
    assert.deepEqual(await style(),['19px','38px',dark?'#70558b':'#ceaff0']);
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.adminTheme),dark?'dark':'light');
    await page.locator('[data-reading-reset]').click();
    assert.equal((await style())[0],'16px');
    await page.locator('summary').first().click();
    await page.waitForFunction(()=>[...document.querySelectorAll('details[open] img')].every(n=>n.naturalWidth>0),null,{timeout:4500});
    assert.equal(requests.length,2);
    await page.locator('[data-cover-target="#home_light"]').setInputFiles({name:'test.png',mimeType:'image/png',buffer:Buffer.from('mock file')});
    await page.waitForFunction(()=>document.querySelector('details img').src.endsWith('test.png?preview=640'),null,{timeout:3500});
    // Hold the response until the user has replaced the pending upload.
    const upload = page.locator('[data-cover-target="#home_light"]');
    const field = page.locator('[name=home_light]');
    for (const choice of ['', '/uploads/admin/backgrounds/test.png']) {
      const media = '**/write/admin/media?*';
      const started = page.waitForRequest(media,{timeout:3500});
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      await page.route(media, async route => {
        await pending;
        await route.fulfill({json:{ok:true,path:'/uploads/admin/backgrounds/late.png'}});
      }, {times:1});
      await upload.setInputFiles({name:'late.png',mimeType:'image/png',buffer:Buffer.from('mock')});
      await started;
      try {
        if (choice) await field.fill(choice);
        else await page.locator('[data-clear-image]').first().click();
      } finally { release(); }
      await page.waitForFunction(()=>!document.querySelector('[data-cover-target="#home_light"]').disabled,null,{timeout:3500});
      assert.equal(await field.inputValue(),choice);
      assert.equal(await page.locator('#home_light-status').textContent(),'');
    }
    await page.waitForFunction(()=>!document.querySelector('[data-clear-image]').hidden,null,{timeout:3500});
    await page.locator('[data-clear-image]').first().click();
    assert.equal(await page.inputValue('[name=home_light]'),'');
    assert.equal((await size())[0],width);
    await page.locator('summary').last().click();
    await page.waitForFunction(()=>[...document.querySelectorAll('details img')].every(n=>n.naturalWidth>0),null,{timeout:4500});
    assert.equal((await size())[0],width);
    assert.deepEqual(errors,[]);
    console.log('PASS',width, dark?'dark':'light',initial);
  } finally {await page.close()}
}

(async()=>{
  const browser=await launch();
  try{for(const width of [390,1440,320,768,1024,1280]) await check(browser,width,[320,768,1280].includes(width));}
  finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
