// Compare the actual desktop canvas to its SVG fallback at matching animation times.
const {chromium}=require('playwright');
const sharp=require('sharp');
const assert=require('node:assert/strict');
const {fixture,ready}=require('./helpers/interaction-fixture.cjs');
const build=process.env.BLOG_INTERACTION_BUILD;
assert(build,'Provide the isolated Hugo source directory including public/');
const times=[0,2460,14100,31330,55200,97000];

// Identify the orbit callback by its first paint, then advance only its clock.
function controlClock(){
  const request=window.requestAnimationFrame.bind(window);
  const clear=CanvasRenderingContext2D.prototype.clearRect;
  let current,orbit,start,stamp;
  window.trailTime=0;
  window.requestAnimationFrame=fn=>request(now=>{
    current=fn;stamp=now;
    try{fn(fn===orbit?start+window.trailTime:now);}
    finally{current=null;}
  });
  CanvasRenderingContext2D.prototype.clearRect=function(...args){
    if(!orbit && current && this.canvas.closest('.has-trail-canvas')){
      orbit=current;start=stamp;
    }
    return clear.apply(this,args);
  };
}

async function sample(page,svg,time){
  await page.evaluate(({svg,time})=>{
    if(svg){
      const el=document.querySelector('.songline-starstream-svg');
      el.pauseAnimations();
      el.setCurrentTime(time/1000);
      for(const a of el.getAnimations({subtree:true})){a.pause();a.currentTime=time;}
    }else window.trailTime=time;
    return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  },{svg,time});
  return sharp(await page.screenshot()).greyscale().raw().toBuffer();
}

function compare(reference,actual,width){
  // A whole-screen mean would pass even with all the fine lines missing.
  let brightness=0,expected=0,bright=0,missing=0;
  for(let i=0;i<reference.length;i++){
    brightness+=actual[i];expected+=reference[i];
    if(reference[i]<=40)continue;
    bright++;
    if(![-width,0,width].some(row=>[-1,0,1].some(x=>actual[i+row+x]>18)))missing++;
  }
  assert(bright>1000 && missing/bright<.01,'Highlights must follow the SVG curve within one pixel');
  assert(Math.abs(brightness/expected-1)<.04,`Preserve integrated brightness: ${brightness} vs ${expected}`);
  return {missing,bright,ratio:brightness/expected};
}

async function verifyBudget(browser){
  const f=await fixture(browser,build,{width:1920});
  const {page,cdp}=f;
  try{
    await ready(page,f.origin,'/friends/');
    const layer=page.locator('.songline-starstream-layer.is-visible');
    const canvas=await layer.locator('canvas').elementHandle();
    // Keep layout constant. Only backing pixel density crosses the budget.
    for(const deviceScaleFactor of [2,1]){
      await cdp.send('Emulation.setDeviceMetricsOverride',{width:1920,height:900,deviceScaleFactor,mobile:false});
      await page.evaluate(()=>window.dispatchEvent(new Event('resize')));
      await layer.locator(deviceScaleFactor===2?'svg':'canvas').waitFor({state:'visible',timeout:3000});
      assert.equal(await layer.locator(':scope > *').count(),1);
      if(deviceScaleFactor===2){
        assert.equal(await canvas.evaluate(c=>c.isConnected || !!(c.width*c.height)),false);
        assert.equal(await layer.locator('svg animate').count(),8);
      }
    }
    assert.deepEqual(f.errors,[]);
    console.log('PASS full-resolution budget switch and recovery');
  }finally{await f.close();}
}

async function verify(browser,width){
  const f=await fixture(browser,build,{width});
  const {page}=f;
  try{
    await page.addInitScript(controlClock);
    await ready(page,f.origin,'/friends/');
    await page.waitForSelector('.songline-starstream-layer.is-visible > canvas');
    await page.waitForTimeout(1500);
    // Isolate the subtle moving strokes against black, without altering their geometry.
    await page.addStyleTag({content:`
      html body.has-site-bg{background:black!important;transition:none!important}
      body.has-site-bg::before,body>*:not(.songline-starstream-layer){display:none!important}`});
    await page.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==='rgb(0, 0, 0)');
    const frames=[];
    for(const t of times)frames.push(await sample(page,false,t));
    const canvas=await page.locator('.has-trail-canvas canvas').elementHandle();
    await canvas.dispatchEvent('contextlost');
    assert.equal(await canvas.evaluate(c=>c.isConnected || !!(c.width*c.height)),false);
    assert.equal(await page.locator('.songline-starstream-svg animate').count(),8);
    const stats=[];
    for(const [i,t] of times.entries())stats.push(compare(await sample(page,true,t),frames[i],width));
    assert.deepEqual(f.errors,[]);
    console.log('PASS',width,stats);
  }finally{await f.close();}
}

(async()=>{
  const browser=await chromium.launch({channel:'msedge',args:['--enable-gpu']});
  try{
    for(const width of [1440,2560])await verify(browser,width);
    await verifyBudget(browser);
  }
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
