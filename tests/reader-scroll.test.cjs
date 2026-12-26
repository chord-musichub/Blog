const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const code=fs.readFileSync(require('node:path').join(__dirname,'../frontend/site/static/js/reader-floating-controls.js'),'utf8');
function setup(reader,withObserver=false){
 let reads=0,writes=0,height=1800,observer;const callbacks=[],events={};
 function button(){return {dataset:{},isConnected:true,shown:false,style:{removeProperty(){writes++;}},classList:{add(){},contains(){return !!this.shown;},toggle(name,value){this.shown=value;}},addEventListener(){},remove(){this.isConnected=false;}};}
 const top=button(),bottom=button();
 const window={location:{href:'http://example.test/posts/'},scrollY:500,innerHeight:800,addEventListener:(name,fn)=>events[name]=fn,removeEventListener:name=>delete events[name],requestAnimationFrame:fn=>{callbacks.push(fn);return callbacks.length;},setTimeout:()=>0,clearTimeout(){}};
 const document={currentScript:null,getElementById:()=>({}),body:{appendChild(node){node.parentNode=this;},get scrollHeight(){reads++;return height;}},documentElement:{classList:{add(){},remove(){},toggle(){}},get scrollHeight(){reads++;return height;},get offsetHeight(){reads++;return height;}},querySelector:()=>reader?{}:null,querySelectorAll:selector=>!reader?[]:selector==='.back-to-top-button'?[top]:selector==='.scroll-to-bottom-button'?[bottom]:[]};
 if(withObserver)window.ResizeObserver=class{
  constructor(callback){this.callback=callback;this.targets=new Set();observer=this;}
  observe(node){this.targets.add(node);}
  disconnect(){this.targets.clear();}
 };
 vm.runInNewContext(code,{window,document,URL});
 window.SonglineNormalizeFloatReadingButtons();reads=0;writes=0;
 return {events,callbacks,top,bottom,window,get observer(){return observer;},resizeContent(h){height=h;observer.callback();},get reads(){return reads;},get writes(){return writes;}};
}
test('reader scroll burst measures once per frame without rewriting positioning',()=>{
 const s=setup(true);for(let i=0;i<240;i++)s.events.scroll();
 assert.equal(s.callbacks.length,1);s.callbacks.shift()();
 assert.equal(s.reads,3);assert.equal(s.writes,0);assert.equal(s.top.classList.shown,true);assert.equal(s.bottom.classList.shown,true);
});
test('after leaving a reader, scroll never reads document heights',()=>{
 const s=setup(false);assert.equal(s.events.scroll,undefined);assert.equal(s.callbacks.length,0);
 assert.equal(s.reads,0);assert.equal(s.writes,0);
});

test('observed readers use only the scroll position until their content or viewport changes',()=>{
 const s=setup(true,true);
 assert.equal(s.observer.targets.size,2);
 for(let i=0;i<30;i++)s.events.resize();
 assert.equal(s.callbacks.length,0,'Unchanged viewport does not schedule another measurement');
 for(let i=0;i<1000;i++){
  s.window.scrollY=i;s.events.scroll();
  assert.equal(s.top.classList.shown,i>360);
  assert.equal(s.bottom.classList.shown,i<640);
 }
 assert.equal(s.callbacks.length,0);
 assert.equal(s.reads,0);
 assert.equal(s.writes,0);
 s.resizeContent(3000);
 assert.equal(s.bottom.classList.shown,true,'late images can add content below the current view');
 assert.equal(s.reads,3);
 s.resizeContent(1800);
 assert.equal(s.bottom.classList.shown,false);
 s.window.innerHeight=350;
 for(let i=0;i<50;i++)s.events.resize();
 assert.equal(s.callbacks.length,1);s.callbacks.shift()();
 assert.equal(s.bottom.classList.shown,true);
 assert.equal(s.reads,9);
 assert.equal(s.writes,0,'resize never reparents or resets inline control styles');
 const observer=s.observer;
 s.events.pagehide();
 assert.equal(observer.targets.size,0);
 assert.equal(s.events.scroll,undefined);
 s.events.pageshow({persisted:true});
 assert.equal(s.observer.targets.size,2);
 assert.equal(typeof s.events.scroll,'function');
 s.events['songline:page-transition-start']();
 assert.equal(s.observer.targets.size,0);
 assert.equal(s.events.scroll,undefined);
 assert.equal(s.events.resize,undefined);
});
