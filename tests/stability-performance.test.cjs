const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
function runtime(idleThrows=false){
 const frames=new Map(),timers=new Map(),idle=new Map(),events=new Map();let next=0,now=0;
 const animations=Array.from({length:20},()=>({playState:'running',playbackRate:1,effect:{target:{isConnected:true}},
  updatePlaybackRate(rate){this.playbackRate=rate;},pause(){this.playState='paused';},play(){this.playState='running';}}));
 const window={innerWidth:1440,innerHeight:900,matchMedia:()=>({matches:false}),addEventListener:(type,fn)=>events.set(type,fn),dispatchEvent(){},
  setTimeout(fn){timers.set(++next,fn);return next;},clearTimeout(id){timers.delete(id);},
  requestAnimationFrame(fn){frames.set(++next,fn);return next;},cancelAnimationFrame(id){frames.delete(id);},
  requestIdleCallback(fn){if(idleThrows)throw Error('unavailable');idle.set(++next,fn);return next;},cancelIdleCallback(id){idle.delete(id);}};
 const document={readyState:'loading',hidden:false,documentElement:{classList:{toggle(){},add(){},remove(){}},setAttribute(){},removeAttribute(){}},
  getAnimations:()=>animations,addEventListener(){}};
 vm.runInNewContext(read('frontend/site/static/js/performance-guard.js'),{window,document,navigator:{},performance:{now:()=>now},CustomEvent:class{},setTimeout:window.setTimeout});
 return {window,document,events,animations,frames,timers,idle,tick(time){now=time;const batch=[...frames.values()];frames.clear();batch.forEach(fn=>fn(now));}};
}
test('a fresh pageshow starts no recovery and stale recovery work never reaches another page',()=>{
 const f=runtime();
 f.window.SonglinePageModules={scan(){}};
 f.window.SonglineDesktopFixedNav={refresh(){}};
 f.tick(1000);
 f.events.get('pageshow')({persisted:false});assert.equal(f.timers.size,0);
 f.events.get('songline:page-swap')();f.events.get('songline:page-swap')();
 assert.equal(f.timers.size,1,'Only the latest swap can resume');
 f.document.hidden=true;f.window.SonglinePerformanceGuard.sync();
 assert.equal(f.timers.size,0);
 f.document.hidden=false;f.window.SonglinePerformanceGuard.sync();
 assert.equal(f.timers.size,3,'Resume, module scan and header refresh');
 f.events.get('songline:page-transition-start')();
 assert.equal(f.timers.size,0);
});
test('animation rate recovery uses one frame chain and rapid hides retain the original rate',()=>{
 const f=runtime(),guard=f.window.SonglinePerformanceGuard;
 for(let cycle=0;cycle<5;cycle++){
  guard.pauseWaapiAnimations();assert(f.animations.every(a=>a.playbackRate===1));
  guard.resumeWaapiAnimations();assert.equal(f.frames.size,1,'Twenty animations share one callback');
  assert(f.animations.every(a=>a.playbackRate===.18));
 }
 f.tick(600);assert.equal(f.frames.size,0);assert(f.animations.every(a=>a.playbackRate===1));
});
test('detached/paused animation ramps stop without retaining a frame loop',()=>{
 const f=runtime(),guard=f.window.SonglinePerformanceGuard;
 guard.pauseWaapiAnimations();guard.resumeWaapiAnimations();
 f.animations.forEach((a,i)=>{if(i%2)a.effect.target.isConnected=false;else a.pause();});
 f.tick(100);assert.equal(f.frames.size,0);assert(f.animations.every(a=>a.playbackRate===1));
});
test('keyed idle/RAF tasks can be replaced and cancelled, including idle fallback',()=>{
 for(const fallback of [false,true]){
  const f=runtime(fallback),r=f.window.SonglineRuntime;let calls=0;
  r.idle('test',()=>calls++);r.idle('test',()=>calls++);
  assert.equal((fallback?f.timers:f.idle).size,1);r.cancelIdle('test');
  assert.equal(f.timers.size+f.idle.size,0);
  r.raf('test',()=>calls++);r.raf('test',()=>calls++);assert.equal(f.frames.size,1);
  r.cancelRaf('test');f.tick(100);assert.equal(calls,0);
 }
});
test('optional tool storage tolerates blocked access and quota errors without stale reads',()=>{
 const f=runtime(),storage=f.window.SonglineRuntime.storage;
 Object.defineProperty(f.window,'localStorage',{configurable:true,get(){throw Error('SecurityError');}});
 assert.equal(storage.getItem('best'),null);storage.setItem('best',128);assert.equal(storage.getItem('best'),'128');
 storage.removeItem('best');assert.equal(storage.getItem('best'),null);
 const saved=new Map([['best','64']]);let full=true;
 Object.defineProperty(f.window,'localStorage',{value:{getItem:key=>saved.get(key)||null,setItem(key,value){if(full)throw Error('QuotaExceededError');saved.set(key,value);},removeItem:key=>saved.delete(key)}});
 storage.setItem('best',256);assert.equal(storage.getItem('best'),'256','Failed persistence must not restore the older best');
 full=false;storage.setItem('best',512);assert.equal(saved.get('best'),'512');
 saved.delete('best');assert.equal(storage.getItem('best'),null,'External clearing does not resurrect old fallback data');
});
test('galaxy has one managed initializer and ignores duplicate identities',()=>{
 const window={};
 const source=read('frontend/site/static/js/pages/friends/galaxy.js').replace('  window.SonglineInitFriendGalaxy = init;','  window.normalizeForTest = normalize; window.SonglineInitFriendGalaxy = init;');
 vm.runInNewContext(source,{window});
 const friends=window.normalizeForTest([{id:'songline',username:'songline'},{id:'a'},{id:' A '},{id:'root'}],{});
 assert.equal(friends.length,2);assert.equal(friends[1].id,'a');
 assert.equal(friends[0].href,'/friends/songline/');assert.equal(friends[1].href,'');
 assert(!source.includes('DOMContentLoaded'));assert(!source.includes("addEventListener('songline:page-swap'"));
 assert(source.includes('delete shell.dataset.friendGalaxyReady'));
 assert(!source.includes("lines.innerHTML = ''"),'Edges are not discarded on layout');
 assert(source.includes('if(friend.configuredLinks) hasConfiguredGraphLinks = true'));
});
test('the inner friend swaps one slot without reshuffling other profiles or links',()=>{
 const source=read('frontend/site/static/js/pages/friends/galaxy.js');
 const ctx={};
 vm.runInNewContext(source.slice(source.indexOf('  function assignSlots('),source.indexOf('  function url(')),ctx);
 for(const [count,from] of [[18,3],[18,13],[6,1],[21,19],[18,-1]]){
  const friends=Array.from({length:count},(_,i)=>({id:'u'+i,username:i===from?'Scanf':'u'+i}));
  ctx.assignSlots(friends,'scanf');
  assert.equal(new Set(friends.map(f=>f.slot)).size,count);
  friends.forEach((friend,i)=>{
   assert.equal(friend.id,'u'+i);
   assert.equal(friend.slot,i===from?13:i===13&&from>=0?from:i);
   assert.equal(!!friend.inner,i===from);
  });
 }
});
test('galaxy limits the first button jump but keeps a wheel burst on its original clock',()=>{
 const source=read('frontend/site/static/js/pages/friends/galaxy.js');
 const frames=new Map(),pan={zoom:1,x:0,y:0};
 let id=0,time=0;
 const context={
  pan,zoomFrame:0,zoomAnimation:null,reducedMotion:false,disposed:false,
  performance:{now:()=>time},document:{hidden:false},stage:{isConnected:true},
  window:{requestAnimationFrame(fn){frames.set(++id,fn);return id;},cancelAnimationFrame(key){frames.delete(key);}},
  syncMotionState(){},movePan(x,y){pan.x=x;pan.y=y;}
 };
 vm.runInNewContext(source.slice(source.indexOf('    function stopZoom('),source.indexOf('    function onZoomControl(')),context);
 function tick(ms){
  time=ms;
  assert.equal(frames.size,1);
  const [next]=frames.values();frames.clear();next(time);
 }
 context.animateZoom(1.15,20,10);
 tick(75);
 assert(pan.zoom>1 && pan.zoom<1.03,'A delayed first frame cannot skip half the curve');
 tick(350);assert.equal(pan.zoom,1.15);assert.equal(frames.size,0);
 context.animateZoom(1.3,35,15,true);
 tick(425);tick(610);
 assert.equal(pan.zoom,1.3);assert.equal(frames.size,0);
 context.animateZoom(1.45,55,20,true);
 context.animateZoom(1.3,35,15,true);
 tick(685);tick(870);
 assert.deepEqual(pan,{zoom:1.3,x:35,y:15});assert.equal(frames.size,0);
});
test('memory room uses one managed initializer and releases the connected DOM marker',()=>{
 const source=read('frontend/site/static/js/pages/friends/memories.js');
 assert(!source.includes('DOMContentLoaded'));assert(!source.includes("addEventListener('songline:page-swap'"));
 assert(source.includes('delete room.dataset.memoryReady'));assert(source.includes('if(disposed || resizeFrame) return'));
 assert(source.includes("removeEventListener('pagehide', onPageHide)"));
});
