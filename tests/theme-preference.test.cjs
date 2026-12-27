const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=file=>fs.readFileSync(path.join(__dirname,'../frontend',file),'utf8');
const head=source('site/layouts/partials/theme-preference.html').match(/<script>([\s\S]*?)<\/script>/)[1];
const body=source('site/layouts/_default/baseof.html').match(/<body[^\n]*>\s*<script>([\s\S]*?)<\/script>/)[1];
const resources=source('shared/js/resource-readiness.js');
const preload=resources.slice(resources.indexOf('  function preloadScene('),resources.indexOf('  function backgroundURLs('));
const transition=source('site/static/js/page-transition-system.js');
const sync=transition.slice(transition.indexOf('  async function syncDocumentShell('),transition.indexOf('  async function hydrateDynamicBits('));
const toggle=source('site/static/js/theme-toggle.js');

function page(section){
 const manifest={textContent:JSON.stringify({forceDark:section==='friends',light:['day'],dark:['night']})};
 return {head:{querySelectorAll:()=>[]},body:{dataset:{pageSection:section}},getElementById:()=>manifest,querySelector:()=>null};
}
function fixture({saved,legacy,section='home',blocked=false}={}){
 const values={'songline-theme':saved,'gexian-admin-theme':legacy},writes=[],requests=[];
 const localStorage={
  getItem(key){if(blocked)throw new Error('blocked');return values[key]??null;},
  setItem(key,value){if(blocked)throw new Error('blocked');writes.push([key,value]);values[key]=value;}
 };
 const root={dataset:{pageSection:section,theme:section==='friends'?'dark':'light'},style:{},
  setAttribute(key,value){if(key==='data-theme')this.dataset.theme=value;},getAttribute(){return this.dataset.theme;}};
 const document=page(section),nextBody=document.body;
 document.body=null;
 document.documentElement=root;
 const context={window:{},root,document,localStorage,navigation:null,syncPageStyles(){},warm:url=>requests.push(url)};
 vm.runInNewContext(head,context);
 document.body=nextBody;
 document.body.classList={add(){this.dark=true;},toggle(name,dark){this.dark=dark;}};
 vm.runInNewContext(body,context);
 const prepare=vm.runInNewContext(preload+'\npreloadScene',context);
 const swap=vm.runInNewContext(sync+'\nsyncDocumentShell',context);
 function check(expected){
  assert.equal(root.dataset.theme,expected);
  assert.equal(!!document.body.classList.dark,expected==='dark');
 }
 function controls(){
  const events={};
  const classes={add(){},remove(){},contains(){return false;}};
  const button={setAttribute(){},removeAttribute(){},classList:classes,closest:()=>button};
  root.classList=classes;
  document.body.getAttribute=()=>document.body.dataset.pageSection;
  document.body.appendChild=()=>{};
  document.querySelectorAll=()=>[button];
  document.createElement=()=>({classList:classes,setAttribute(){},remove(){}});
  document.addEventListener=context.window.addEventListener=(name,fn)=>{events[name]=fn;};
  context.window.setTimeout=context.requestAnimationFrame=fn=>fn();
  context.performance=performance;
  vm.runInNewContext(toggle,context);
  return {button,refresh:events['songline:page-swap'],async click(){
   events.click({target:button,preventDefault(){}});
   await new Promise(resolve=>setImmediate(resolve));
  }};
 }
 return {check,prepare,swap,controls,preference:context.window.SonglineTheme,writes,requests};
}
test('public entry defaults to light, respects saved preferences and never persists a default',()=>{
 for(const [options,expected] of [
  [{},'light'],[{blocked:true},'light'],[{saved:'invalid'},'light'],[{saved:'dark'},'dark'],
  [{saved:'light',legacy:'dark'},'light'],[{legacy:'dark'},'dark'],[{saved:'invalid',legacy:'dark'},'dark']
 ]){
  const f=fixture(options);
  f.check(expected);
  f.prepare();
  f.prepare(page('posts'));
  const scene=expected==='dark'?'night':'day';
  assert.deepEqual(f.requests,[scene,scene]);
  assert.deepEqual(f.writes,[]);
 }
});
test('Friends night scene does not leak into subsequent page preloads or theme choices',async()=>{
 for(const blocked of [false,true]){
  const f=fixture({section:'friends',blocked});
  const ui=f.controls();
  await ui.click();
  f.check('dark');
  assert.match(ui.button.innerHTML,/moon-icon/);
  f.prepare(page('posts'));
  await f.swap(page('posts'));
  f.check('light');
  assert.deepEqual(f.writes,[]);
  f.prepare(page('friends'),'light');
  await f.swap(page('friends'));
  f.check('dark');
  assert.equal(f.preference.read(),'light');
  await f.swap(page('home'));
  ui.refresh();
  f.check('light');
  assert.match(ui.button.innerHTML,/sun-icon/);
  await ui.click();
  f.check('dark');
  f.prepare(page('tools'));
  await f.swap(page('tools'));
  f.check('dark');
  assert.deepEqual(f.requests,['day','night','night']);
  assert.deepEqual(f.writes,blocked?[]:[['songline-theme','dark']]);
 }
});
