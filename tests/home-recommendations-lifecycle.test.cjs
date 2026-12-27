const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(count=2,observe=false){
 function element(){
  const listeners=new Map(),classes=new Set();
  return {dataset:{},isConnected:true,attributes:{},classList:{add(...names){names.forEach(n=>classes.add(n));},remove(...names){names.forEach(n=>classes.delete(n));},toggle(name,on){if(on)classes.add(name);else classes.delete(name);},contains:name=>classes.has(name)},addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);},emit(type,event={}){for(const fn of [...(listeners.get(type)||[])])fn(event);},listenerCount(){return [...listeners.values()].reduce((sum,set)=>sum+set.size,0);},setAttribute(name,value){this.attributes[name]=value;},removeAttribute(name){delete this.attributes[name];},querySelector(){return null;}};
 }
 const frames=new Map(),timers=new Map();let serial=0,fallbacks=0;
 const panel=element(),copy=element(),tip=element(),next=element(),previous=element();
 panel.querySelector=selector=>selector==='[data-home-recommend-next]'?next:selector==='[data-home-recommend-previous]'?previous:null;
 const indicators=Array.from({length:count},element),cards=Array.from({length:count},element);
 indicators.forEach((item,i)=>item.dataset.homeRecommendIndex=String(i));copy.dataset.homeCopyEmail='mail@example.test';
 const homePanel={dataset:{homePanelState:'system'}};
 panel.closest=()=>homePanel;panel.contains=()=>false;panel.matches=()=>false;
 panel.querySelectorAll=selector=>selector==='[data-home-recommend-indicator]'?indicators:cards;
 const window=element(),document=element();document.visibilityState='visible';
 if(observe)window.IntersectionObserver=class{
  constructor(fn){window.setVisible=value=>fn([{isIntersecting:value}]);}
  observe(node){assert.equal(node,panel);}
  disconnect(){window.disconnected=true;}
 };
 document.querySelector=selector=>selector==='[data-home-recommendations]'?panel:selector==='[data-home-copy-email]'?copy:selector==='[data-home-copy-tip]'?tip:null;
 document.createElement=()=>{fallbacks++;return {setAttribute(){},style:{},select(){},remove(){}};};document.body={appendChild(){}};document.execCommand=()=>true;
 window.matchMedia=()=>({matches:false});window.isSecureContext=true;
 window.setTimeout=(fn,delay)=>{timers.set(++serial,{fn,delay});return serial;};window.clearTimeout=id=>timers.delete(id);
 window.requestAnimationFrame=fn=>{frames.set(++serial,fn);return serial;};window.cancelAnimationFrame=id=>frames.delete(id);
 let copyResolve,copyReject;const clipboard={writeText:()=>new Promise((resolve,reject)=>{copyResolve=resolve;copyReject=reject;})};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../frontend/site/static/js/pages/home/recommendations.js'),'utf8'),{window,document,navigator:{clipboard},console});
 window.SonglineInitHomeRecommendations(document);
 return {window,document,panel,copy,tip,cards,indicators,frames,timers,next,previous,all:[window,document,panel,copy,next,previous,...indicators],fallbacks:()=>fallbacks,resolveCopy:()=>copyResolve(),rejectCopy:()=>copyReject(new Error('permission')),flushFrames(){for(const [id,fn] of [...frames]){frames.delete(id);fn();}}};
}
test('recommendation departure removes local/global listeners and every scheduled task',async()=>{
 const f=fixture();f.panel.emit('focusout');f.indicators[1].emit('click');await settle();
 assert(f.frames.size>0);assert(f.timers.size>0);
 f.window.emit('songline:page-transition-start',{detail:{from:'/'}});
 assert.equal(f.frames.size,0);assert.equal(f.timers.size,0);assert.equal(f.all.reduce((sum,e)=>sum+e.listenerCount(),0),0);
 assert.equal(f.panel.dataset.recommendationsReady,undefined);
 f.panel.emit('mouseleave');assert.equal(f.timers.size,0);
 f.window.SonglineInitHomeRecommendations(f.document);assert.equal(f.panel.dataset.recommendationsReady,'1');
 assert.equal(f.indicators[1].listenerCount(),1,'Reinitialization does not leave a second handler');
});
test('recommendations suspend offscreen, reject a late image and resume only once',async()=>{
 const f=fixture(3,true);
 let resolveImage;
 f.cards[1].querySelector=()=>({dataset:{},getAttribute:()=>'/covers/second.png'});
 f.window.SonglineResources={image:()=>new Promise(resolve=>resolveImage=resolve)};
 const [id,timer]=[...f.timers.entries()][0];
 f.timers.delete(id);timer.fn();
 f.window.setVisible(false);
 f.panel.emit('mouseleave');
 assert.equal(f.timers.size,0);
 resolveImage({failed:false});await settle();
 assert(f.cards[0].classList.contains('is-active'));
 f.document.visibilityState='hidden';f.window.setVisible(true);
 assert.equal(f.timers.size,0);
 f.document.visibilityState='visible';f.document.emit('visibilitychange');
 f.window.setVisible(true);assert.equal(f.timers.size,1);
 f.window.__songlineHomeRecommendationsCleanup();
 assert(f.window.disconnected);
 f.window.setVisible(false);f.window.setVisible(true);
 assert.equal(f.timers.size,0);
});
test('late image and clipboard responses cannot mutate or schedule a departed recommendation panel',async()=>{
 const f=fixture();let resolveImage;const image={dataset:{},getAttribute:()=>null};f.cards[1].querySelector=()=>image;
 f.window.SonglineResources={image:()=>new Promise(resolve=>resolveImage=resolve)};
 f.indicators[1].emit('click');f.copy.emit('click');
 f.window.__songlineHomeRecommendationsCleanup();resolveImage({failed:false});f.rejectCopy();await settle();
 assert(f.cards[0].classList.contains('is-active'));assert(!f.cards[1].classList.contains('is-active'));
 assert.equal(f.fallbacks(),0,'A late rejection cannot start a fallback clipboard write');assert.equal(f.tip.textContent,undefined);
 assert.equal(f.timers.size,0);assert.equal(f.frames.size,0);
});
test('inactive cover starts only on selection and is reused on later selections',async()=>{
 const f=fixture();
 let writes=0,src;
 const image={
  dataset:{homeCoverSrc:'/covers/second.png'},
  getAttribute:()=>src,
  set src(value){src=value;writes++;}
 };
 f.cards[1].querySelector=()=>image;
 f.window.SonglineResources={image:async img=>{assert.equal(img.getAttribute('src'),'/covers/second.png');return {failed:false};}};
 assert.equal(writes,0);
 f.indicators[1].emit('click');await settle();
 assert(f.cards[1].classList.contains('is-active'));
 f.indicators[0].emit('click');await settle();
 f.indicators[1].emit('click');await settle();
 assert.equal(writes,1);
});
test('rapid switches release all inactive cards after their fades',async()=>{
 const f=fixture(3);
 f.indicators[1].emit('click');await settle();
 f.indicators[2].emit('click');await settle();
 assert(f.cards[0].classList.contains('is-leaving'));
 assert(f.cards[1].classList.contains('is-leaving'));
 const fades=[...f.timers.values()].filter(timer=>timer.delay===680);
 assert.equal(fades.length,1);
 fades[0].fn();
 assert(f.cards.every(card=>!card.classList.contains('is-leaving')));
 assert(f.cards[2].classList.contains('is-active'));
});
test('BFCache suspends work without unbinding controls and restores a single carousel timer',async()=>{
 const f=fixture();f.flushFrames();const listeners=f.all.reduce((sum,e)=>sum+e.listenerCount(),0);
 for(let i=0;i<3;i++){
  f.window.emit('pagehide',{persisted:true});assert.equal(f.frames.size,0);assert.equal(f.timers.size,0);
  assert.equal(f.all.reduce((sum,e)=>sum+e.listenerCount(),0),listeners);
  f.window.emit('pageshow',{persisted:true});assert.equal(f.timers.size,1);
 }
 f.indicators[1].emit('click');await settle();assert(f.cards[1].classList.contains('is-active'));
 f.window.emit('pagehide',{persisted:false});assert.equal(f.all.reduce((sum,e)=>sum+e.listenerCount(),0),0);assert.equal(f.timers.size,0);
});

function delayedCovers(){
 const f=fixture(3,true),requests=[];
 f.cards.forEach((card,index)=>card.querySelector=()=>({dataset:{},index}));
 f.window.SonglineResources={image:img=>new Promise(resolve=>requests.push({index:img.index,resolve}))};
 return {...f,requests};
}
test('rapid steps use the requested slide and ignore stale cover completions',async()=>{
 const f=delayedCovers();
 f.next.emit('click');f.next.emit('click');
 assert.deepEqual(f.requests.map(r=>r.index),[1,2]);
 assert.equal(f.indicators[1].attributes['data-pending'],undefined);
 assert.equal(f.indicators[2].attributes['data-pending'],'');
 assert.equal(f.indicators[0].attributes['aria-current'],'true');
 assert.equal(f.timers.size,0);
 f.requests[1].resolve({failed:false});await settle();
 f.requests[0].resolve({failed:false});await settle();
 assert.equal(f.indicators[2].attributes['aria-current'],'true');
 assert.equal(f.indicators[2].attributes['data-pending'],undefined);
 assert.equal([...f.timers.values()].filter(t=>t.delay===5200).length,1);
});
test('selecting the current slide cancels an outstanding switch, including reverse steps',async()=>{
 const f=delayedCovers();
 f.previous.emit('click');f.next.emit('click');
 f.next.emit('click');f.indicators[0].emit('click');
 f.requests.forEach(r=>r.resolve({failed:false}));await settle();
 assert.equal(f.indicators[0].attributes['aria-current'],'true');
 assert(f.indicators.every(i=>!('data-pending' in i.attributes)));
 assert.equal(f.timers.size,1);
});
test('autoplay waits for the cover, reuses a matching click and recovers after failure',async()=>{
 const f=delayedCovers();
 const [id,timer]=[...f.timers][0];f.timers.delete(id);timer.fn();
 assert.equal(f.timers.size,0);
 f.panel.emit('mouseenter');f.next.emit('click');
 assert.equal(f.requests.length,1);
 assert.equal(f.indicators[1].attributes['data-pending'],'');
 f.requests[0].resolve({failed:true});await settle();
 assert.equal(f.indicators[1].attributes['data-pending'],undefined);
 assert.equal(f.indicators[0].attributes['aria-current'],'true');
 f.panel.emit('mouseleave');assert.equal(f.timers.size,1);
 f.next.emit('click');f.window.setVisible(false);
 assert.equal(f.indicators[1].attributes['data-pending'],undefined);
 f.requests[1].resolve({failed:false});await settle();
 assert.equal(f.indicators[0].attributes['aria-current'],'true');
 assert.equal(f.timers.size,0);
});
