const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const repo=path.resolve(__dirname,'..');
function loader(){
 const requested=[],scripts=[];
 const window={location:{href:'https://loader.test/'},matchMedia:()=>({matches:true}),addEventListener(){}};
 const document={body:{dataset:{}},querySelector:()=>({inert:true}),currentScript:null};
 document.createElement=()=>({dataset:{},remove(){this.removed=true;}});
 document.head={appendChild(script){requested.push(script.src);scripts.push(script);}};
 const code=fs.readFileSync(path.join(repo,'frontend/site/static/js/page-modules.js'),'utf8').replace('  var scanTimer = 0;','  window.testLoad = (key, root = document) => loadScript(modules.find(mod => mod.key === key), root); window.testLoaded = loaded; return;');
 vm.runInNewContext(code,{window,document,URL,console});
 return {window,requested,scripts};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('inert or failed tags do not masquerade as initialized modules; retries work',async()=>{
 const f=loader();const first=f.window.testLoad('random-number');await settle();
 assert.equal(f.scripts.length,1,'An inert script tag cannot suppress loading');
 const rejected=assert.rejects(first,/Module failed/);f.scripts[0].onerror();await rejected;
 assert.equal(f.window.testLoaded['random-number'],undefined);
 const retry=f.window.testLoad('random-number');await settle();let calls=0;
 f.window.SonglineInitRandomNumber=()=>calls++;f.scripts[1].onload();await retry;
 await f.window.testLoad('random-number');assert.equal(f.scripts.length,2);assert.equal(calls,2,'Cached code initializes each new page');
});
test('dependent tools wait for exported APIs even when network finishes out of order',async()=>{
 const f=loader();let calls=0;
 const task=f.window.testLoad('2048');await settle();
 assert.equal(f.scripts.length,4);assert(!f.requested.some(src=>src.includes('/game-2048.js')));
 const api=['Songline2048Engine','SonglineCreate2048Renderer','SonglineCreate2048Leaderboard','SonglineCreate2048Audio'];
 for(const index of [3,1,2,0]){f.window[api[index]]=()=>{};f.scripts[index].onload();await settle();}
 assert.equal(f.scripts.length,5,'Main controller loads only after all dependencies execute');
 f.window.SonglineInit2048=()=>{for(const name of api)assert(f.window[name]);calls++;};
 f.scripts[4].onload();await task;assert.equal(calls,1);
});
test('API-less successful responses are rejected rather than exposing inert UI',async()=>{
 const f=loader();const task=f.window.testLoad('gacha');await settle();
 const rejected=assert.rejects(task,/Module API missing: gacha/);f.scripts[0].onload();await rejected;
 assert.equal(f.window.testLoaded.gacha,undefined);
 assert.equal(f.scripts[0].removed,true,'API-less script tags do not accumulate on retry');
});
test('late module responses cannot initialize a detached page but remain reusable',async()=>{
 const f=loader(),oldRoot={isConnected:true},newRoot={isConnected:true};let calls=0;
 const task=f.window.testLoad('random-number',oldRoot);await settle();
 oldRoot.isConnected=false;f.window.SonglineInitRandomNumber=()=>calls++;
 f.scripts[0].onload();await task;assert.equal(calls,0);
 await f.window.testLoad('random-number',newRoot);assert.equal(calls,1);
 assert.equal(f.scripts.length,1,'Late code is reusable without re-fetching');
});
test('legacy tools use one managed entry and expose repeat-safe initializers',()=>{
 const registry=fs.readFileSync(path.join(repo,'frontend/site/static/js/page-modules.js'),'utf8');
 for(const name of ['random-number','gacha','focus-timer','markdown-previewer']){
  const template=fs.readFileSync(path.join(repo,'frontend/site/layouts/tools',name+'.html'),'utf8');
  assert(!template.includes('/js/tools/'+name+'.js'),'No duplicated or re-executed main script: '+name);
  assert(registry.includes("key:'"+name+"'"));
 }
 assert(!fs.existsSync(path.join(repo,'frontend/site/static/js/tools/index.js')),'Retired competing search owner is removed');
});
function toolClock(name,controls,settings={}){
 const tasks=new Map(),events=new Map(),storage=new Map([['songline_focus_timer_settings',JSON.stringify(settings)]]);
 let next=0,now=1000,observer=null;
 const element=()=>({classList:{add(){},remove(){},toggle(){}},getBoundingClientRect:()=>({top:20,bottom:40})});
 const root={...element(),dataset:{},isConnected:true,addEventListener(){},querySelector:selector=>controls[selector],querySelectorAll:()=>[]};
 const localStorage={getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)};
 const window={
  SonglineRuntime:{storage:localStorage},
  IntersectionObserver:class{constructor(fn){observer=fn;}observe(){}disconnect(){observer=null;}},
  setTimeout(fn,ms){tasks.set(++next,{fn,ms});return next;},clearTimeout(id){tasks.delete(id);},
  addEventListener(type,fn){events.set(type,fn);},removeEventListener(type,fn){if(events.get(type)===fn)events.delete(type);}
 };
 window.setInterval=window.setTimeout;
 const document={querySelector:()=>root,querySelectorAll:()=>[root],createElement:element,createDocumentFragment:()=>({appendChild(){}}),
  addEventListener:window.addEventListener,removeEventListener:window.removeEventListener};
 vm.runInNewContext(fs.readFileSync(path.join(repo,'frontend/site/static/js/tools',name+'.js'),'utf8'),{
  window,document,localStorage,console,AbortController,fetch:async()=>({ok:true,json:async()=>({scores:[]})}),
  clearInterval:window.clearTimeout,Date:class extends Date{static now(){return now;}},performance:{now:()=>now}
 });
 return {window,document,storage,tasks,advance:ms=>{now+=ms;},inView:value=>observer([{isIntersecting:value}]),
  fire:(type,event)=>events.get(type)(event),pending:()=>{assert.equal(tasks.size,1);return [...tasks.values()][0];},
  leave(){events.get('songline:page-transition-start')();assert.equal(tasks.size,0);assert.equal(observer,null);assert.equal(events.size,0);}
 };
}
test('focus clock sleeps offscreen, catches up from its deadline and fires once',()=>{
 let click,animations=0;
 const time={classList:{toggle(){}}},button={dataset:{},setAttribute(){},addEventListener(type,fn){click=fn;}};
 const progress={style:{},animate(){animations++;return {cancel(){animations--;}};}};
 const f=toolClock('focus-timer',{'[data-focus-toggle]':button,'[data-focus-time]':time,'[data-focus-progress]':progress,'[data-focus-orbit]':{}});
 const toggle=()=>click({preventDefault(){},stopPropagation(){}});
 f.window.SonglineInitFocusTimer(f.document);toggle();
 for(let i=0;i<5;i++){f.fire('visibilitychange');assert.equal(f.pending().ms,1000);assert.equal(animations,1);}
 f.advance(3500);f.inView(false);assert.equal(f.pending().ms,1496500);assert.equal(animations,0);
 f.document.hidden=true;f.fire('visibilitychange');f.inView(true);assert.equal(f.pending().ms,1496500);
 f.advance(1000);f.document.hidden=false;f.fire('visibilitychange');assert.equal(time.textContent,'24:56');assert.equal(f.pending().ms,500);
 toggle();assert.equal(f.tasks.size,0);assert.equal(animations,0);
 f.advance(1000);toggle();f.fire('pagehide',{persisted:true});assert.equal(f.tasks.size,0);assert.equal(animations,0);
 f.advance(1000);f.fire('pageshow',{persisted:true});assert.equal(time.textContent,'24:55');
 f.inView(false);const alarm=f.pending();f.advance(alarm.ms);f.tasks.clear();alarm.fn();f.fire('visibilitychange');
 assert.equal(time.textContent,'00:00');assert.equal(f.tasks.size,0);
 assert.equal(Object.values(JSON.parse(f.storage.get('songline_focus_timer_stats')))[0].count,1);
 toggle();f.leave();assert.equal(animations,0);
});
test('minute-only focus display follows hour and minute rounding boundaries',()=>{
 let click;
 const time={classList:{toggle(){}}},button={dataset:{},setAttribute(){},addEventListener(type,fn){click=fn;}};
 const progress={style:{},animate(){return {cancel(){}};}};
 const f=toolClock('focus-timer',{'[data-focus-toggle]':button,'[data-focus-time]':time,'[data-focus-progress]':progress},
  {durationMinutes:60,showSeconds:false});
 f.window.SonglineInitFocusTimer(f.document);click({preventDefault(){},stopPropagation(){}});
 assert.equal(time.textContent,'1:00');assert.equal(f.pending().ms,1000);
 const tick=()=>{const task=f.pending();f.tasks.clear();f.advance(task.ms);task.fn();};
 tick();assert.equal(time.textContent,'60 分钟');assert.equal(f.pending().ms,59000);
 tick();assert.equal(time.textContent,'59 分钟');assert.equal(f.pending().ms,60000);
 f.leave();
});
test('typing display sleeps independently of the elapsed score and resumes only once',()=>{
 let type,article='';
 const time={},input={dataset:{},value:'',addEventListener(name,fn){if(name==='input')type=fn;}};
 const text={addEventListener(){},replaceChildren(){},getBoundingClientRect:()=>({top:0,bottom:120})};
 const f=toolClock('typing-practice',{'[data-typing-time]':time,'[data-typing-input]':input,'[data-typing-text]':text});
 f.document.createDocumentFragment=()=>({appendChild(node){article+=node.textContent;}});
 f.window.SonglineInitTypingPractice(f.document);input.value=article[0];type();assert.equal(f.pending().ms,80);
 f.advance(80);f.pending().fn();assert.equal(time.textContent,'0.08s');
 f.inView(false);assert.equal(f.tasks.size,0);f.advance(2500);
 f.document.hidden=true;f.fire('visibilitychange');f.inView(true);assert.equal(f.tasks.size,0);
 f.document.hidden=false;f.fire('visibilitychange');f.fire('visibilitychange');assert.equal(time.textContent,'2.58s');assert.equal(f.pending().ms,80);
 f.fire('pagehide',{persisted:true});assert.equal(f.tasks.size,0);f.advance(1000);f.fire('pageshow',{persisted:true});
 assert.equal(time.textContent,'3.58s');assert.equal(f.pending().ms,80);
 f.inView(false);f.advance(300);input.value=article;type();f.inView(true);
 assert.equal(time.textContent,'3.88s');assert.equal(input.dataset.finalTime,'3880');assert.equal(f.tasks.size,0);f.leave();
});
test('2048 audio engine is disposable and cannot reopen a departed game context',()=>{
 let closes=0;
 class AudioContext{constructor(){this.state='running';}close(){this.state='closed';closes++;return Promise.resolve();}}
 const window={AudioContext};
 vm.runInNewContext(fs.readFileSync(path.join(repo,'frontend/site/static/js/tools/game-2048-audio.js'),'utf8'),{window});
 const audio=window.SonglineCreate2048Audio({isEnabled:()=>true});assert(audio.ensureAudio());
 audio.destroy();audio.destroy();assert.equal(closes,1);assert.equal(audio.ensureAudio(),null);
});
