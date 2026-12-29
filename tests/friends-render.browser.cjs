// Compare isolated builds with the same number of input frames. This probe
// counts writes, not DOM reads: reading layout during the drag would skew it.
const {chromium} = require('playwright');
const {fixture, ready} = require('./helpers/interaction-fixture.cjs');
const assert = require('node:assert/strict');
const builds = [process.env.BLOG_INTERACTION_BASELINE, process.env.BLOG_INTERACTION_BUILD].filter(Boolean);
assert(builds.length, 'Provide an isolated BLOG_INTERACTION_BUILD');

async function measure(browser, build, width, route){
  const f = await fixture(browser, build, {width, theme:'dark'});
  const {page, cdp} = f;
  try {
    await ready(page, f.origin, route);
    await page.waitForTimeout(1200);
    await cdp.send('Performance.enable');
    const metrics = async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]));
    const before = await metrics();
    const result = await page.evaluate(async()=>{
      const stage = document.querySelector('[data-galaxy-stage], [data-memory-viewport]');
      const layer = stage.querySelector('[data-galaxy-world], [data-memory-track]');
      const nodes = [...layer.querySelectorAll('[data-friend-id], [data-center-open], [data-edge], [data-memory-open]')];
      const next = ()=>new Promise(requestAnimationFrame);
      let moved = 0, writes = 0, detached = false, last = layer.style.transform;
      const observer = new MutationObserver(records=>{
        for(const record of records){
          if(record.type==='childList'){
            for(const removed of record.removedNodes) if(nodes.some(n=>removed.contains(n))) detached=true;
          }else if(record.target!==layer && layer.contains(record.target)) writes++;
        }
      });
      observer.observe(stage,{subtree:true,childList:true,attributeFilter:['style']});
      // Synthetic events keep the input path deterministic. Native capture,
      // touch, inertia and zoom are covered separately by the gesture tests.
      stage.setPointerCapture = ()=>{};
      const send = (type,dx,dy)=>stage.dispatchEvent(new PointerEvent(type,{
        pointerId:8,isPrimary:true,button:0,pointerType:'mouse',bubbles:true,
        clientX:innerWidth*(.35+dx),clientY:innerHeight*(.46+dy)
      }));
      send('pointerdown',0,0);
      for(let i=1;i<=90;i++){
        const a=i*Math.PI/45;
        send('pointermove',.14*(1-Math.cos(a)),.14*Math.sin(a));
        await next();
        if(layer.style.transform!==last) moved++;
        last=layer.style.transform;
      }
      observer.disconnect();
      send('pointercancel',0,0);
      return {writes,moved,nodes:nodes.length,retained:!detached && nodes.every(n=>stage.contains(n)),height:layer.offsetHeight};
    });
    const after = await metrics();
    assert(result.retained && result.nodes && result.moved>=75,JSON.stringify(result));
    assert.deepEqual(f.errors,[]);
    for(const key of ['RecalcStyleDuration','LayoutDuration','ScriptDuration','TaskDuration']){
      result[key] = +((after[key]-before[key])*1000).toFixed(2);
    }
    console.log(JSON.stringify({build,width,route,...result}));
  }finally{await f.close();}
}

(async()=>{
  const browser = await chromium.launch({channel:'msedge',args:['--enable-gpu']});
  try {
    for(let i=0;i<Number(process.env.RENDER_RUNS||1);i++){
      for(const width of [1440,390]) for(const route of ['/friends/','/friends/memories/']){
        for(const build of i%2 ? [...builds].reverse() : builds) await measure(browser,build,width,route);
      }
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
