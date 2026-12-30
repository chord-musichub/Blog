// Run against the read-only TestCreatorCenterVisualPreview, without starting music.
const {launch} = require('./helpers/interaction-fixture.cjs');
const assert = require('node:assert/strict');
const base = process.env.ADMIN_UI_URL || 'http://127.0.0.1:8091';

async function check(browser,width){
  const page = await browser.newPage({viewport:{width,height:850}});
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  const link = name=>page.locator('.creator-rail [data-cc-page="'+name+'"]');
  const click = name=>link(name).evaluate(node=>node.click());
  async function at(name){
    await page.waitForFunction(name=>document.querySelector('.creator-rail [aria-current]')?.dataset.ccPage===name &&
      !document.querySelector('[data-admin-client-nav][data-loading]'),name);
    assert(await page.evaluate(()=>window.rail===document.querySelector('.creator-rail') &&
      window.header===document.querySelector('[data-admin-client-nav]') &&
      document.querySelectorAll('.creator-rail-backdrop').length===1 && !document.querySelector('main').inert));
  }
  // Never release the old response until the new destination is interactive.
  async function overtake(pattern,first,last){
    let release;
    const gate = new Promise(resolve=>{release=resolve;});
    let held;
    const blocked = new Promise(resolve=>{held=resolve;});
    const hold = async route=>{
      held();
      await gate;
      await route.continue().catch(()=>{});
    };
    await page.route(pattern,hold);
    try{
      await click(first);
      await Promise.race([blocked,page.waitForTimeout(2500).then(()=>{throw new Error('No interception for '+pattern);})]);
      assert.equal(await page.locator('[data-admin-client-nav][data-loading]').count(),1);
      assert.equal(await link(first).getAttribute('aria-busy'),'true');
      await click(last);
      await at(last);
    }finally{release();await page.unroute(pattern,hold);}
    assert.equal(await page.locator('link[media="not all"]').count(),0);
    assert.equal(await page.locator('.creator-rail [aria-busy]').count(),0);
  }
  try{
    await page.goto(base+'/write/');
    await page.evaluate(async()=>{
      await import(document.querySelector('script[data-creator-navigation]').dataset.creatorNavigation);
      window.rail=document.querySelector('.creator-rail');
      window.header=document.querySelector('[data-admin-client-nav]');
    });
    let reads=0;
    page.on('request',req=>{if(new URL(req.url()).pathname==='/write/account') reads++;});
    if(width<=700) await page.locator('.rail-toggle').click();
    await Promise.all([page.waitForRequest('**/write/account'),width<=700 ?
      link('account').dispatchEvent('pointerdown',{pointerType:'touch'}) : link('account').hover()]);
    await link('account').click();
    await at('account');
    assert.equal(reads,1);
    await page.locator('[data-password-toggle][data-ready]').first().evaluate(button=>{
      const input=document.querySelector(button.dataset.passwordToggle);
      button.click();
      if(input.type!=='text') throw new Error('password toggle did not rebind');
    });
    await overtake('**/write/compose/memories','memories','projects');
    await overtake('**/write/account','account','projects');
    await overtake('**/static/site-settings.js*','site','memories');
    await overtake('**/static/media-admin.css*','media','home');
    await page.keyboard.press('/');
    assert(await page.locator('[data-manuscript-search]').evaluate(node=>node===document.activeElement));
    await page.goBack();
    await at('memories');
    await page.goForward();
    await at('home');
    const before=await page.locator('html').getAttribute('data-admin-theme');
    await page.locator('[data-admin-theme-toggle]').click();
    assert.notEqual(await page.locator('html').getAttribute('data-admin-theme'),before);
    await page.locator('.rail-publish').evaluate(node=>node.click());
    await page.waitForSelector('#md');
    await page.waitForSelector('[data-admin-client-nav][data-loading]',{state:'detached'});
    let resume;
    const suspended = new Promise(resolve=>{resume=resolve;});
    await page.route('**/write/compose/projects',async route=>{
      await suspended;
      await route.continue().catch(()=>{});
    });
    try{
      await Promise.all([page.waitForRequest('**/write/compose/projects'),click('projects')]);
      await page.fill('#md','keep this draft');
      await page.waitForSelector('[data-admin-client-nav][data-loading]',{state:'detached'});
    }finally{resume();}
    page.once('dialog',dialog=>dialog.dismiss());
    await click('account');
    assert.equal(await page.inputValue('#md'),'keep this draft');
    assert.deepEqual(errors,[]);
    console.log('PASS workspace',width);
  }finally{await page.close();}
}

(async()=>{
  const browser=await launch();
  try{for(const width of [1440,390]) await check(browser,width);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
