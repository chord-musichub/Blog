const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
test('shared reader builds a six-level escaped directory with unique anchors',()=>{
 const listeners=[],window={dispatchEvent(){}};
 const document={addEventListener:(type,fn)=>listeners.push(fn)};
 const context={window,document,Event};const code=read('frontend/site/static/js/article-reading.js');
 vm.runInNewContext(code,context);vm.runInNewContext(code,context);assert.equal(listeners.length,1,'One directory delegate after repeated loading');
 const headings=[
  {tagName:'H1',id:'same',textContent:'第一章'},
  {tagName:'H2',id:'same',textContent:'重复'},
  {tagName:'H4',id:'',textContent:'<script> & " 标题'},
  {tagName:'H5',id:'',textContent:'constructor'},
  {tagName:'H6',id:'',textContent:'__proto__'},
  {tagName:'H2',id:'',textContent:'重复'}
 ];
 const toc={innerHTML:''};window.SonglineReading.buildToc({querySelectorAll:()=>headings},toc);
 assert.equal(new Set(headings.map(x=>x.id)).size,6);assert(toc.innerHTML.includes('data-toc-level="6"'));
 assert(toc.innerHTML.includes('&lt;script&gt; &amp; &quot; 标题'));assert(!toc.innerHTML.includes('<script>'));
 assert(toc.innerHTML.includes('<ul><li'),'Nested tree is shared with article CSS');
 window.SonglineReading.buildToc({querySelectorAll:()=>[]},toc);assert(!toc.innerHTML.includes('href='),'Empty content clears old links');
});
test('the home intro starts only when its assets and preparation are current',async()=>{
 async function boot(assets,{prepared=true,reduced=false}={}){
  const result={intro:0,entry:0};
  const window={__songlineHomeBootAssets:assets,matchMedia:()=>({matches:reduced}),SonglineHomeBoot:{run(){result.intro++;}},SonglineResources:{enter(){result.entry++;}}};
  await vm.runInNewContext(read('frontend/site/static/js/page-transition.js').replace('else initialize();','else return initialize();'),{window,document:{readyState:'complete',documentElement:{classList:{contains:()=>prepared,remove(){}}}},clearTimeout(){}});
  return result;
 }
 assert.deepEqual(await boot(undefined),{intro:0,entry:1});
 assert.deepEqual(await boot(Promise.resolve(true)),{intro:1,entry:0});
 for(const flag of [{prepared:false},{reduced:true}])assert.deepEqual(await boot(Promise.resolve(true),flag),{intro:0,entry:1});
 assert.deepEqual(await boot(Promise.resolve(false)),{intro:0,entry:1});
});
test('preview uses the actual reader structure and has no old layout stylesheet',()=>{
 const template=read('frontend/site/layouts/tools/markdown-previewer.html');
 for(const token of ['article-reader markdown-body','article-toc-rail','data-md-choose','type="button"','aria-live="polite"'])assert(template.includes(token));
 assert(!fs.existsSync(path.join(__dirname,'../frontend/site/static/css/tools/markdown-previewer-base.css')));
 const css=read('frontend/site/static/css/tools/markdown-previewer.css');
 assert(css.includes(':not([data-md-state="ready"])'),'Only the empty import frame has a separate compact layout');
 assert(!css.includes('grid-template-columns'),'Reading uses the article external rail, not an internal directory column');
 assert(!css.includes('position:static'),'Preview cannot move the article rail into the glass panel');
 assert(!css.includes('md-live-preview'),'No independent reader sizing overrides');
 assert(template.includes('拖入或选择 .md 文件'),'Import has concise functional guidance');
 assert(template.includes('data-toc-state="expanded" hidden'),'No blank reading card before import');
 for(const text of ['仅在本机预览','尚未选择文件','选择文件后预览','选择文件后生成目录','data-md-size'])assert(!template.includes(text),'No extra helper text: '+text);
 const controller=read('frontend/site/static/js/tools/markdown-previewer.js');assert(controller.includes('SonglineReading.buildToc'));
 assert(!controller.includes('function slugify'),'Preview has no divergent heading implementation');
 assert(read('frontend/site/static/js/article-render-sync.js').includes('SonglineReading.buildToc'));
});
test('external tool icon URLs do not use Google or local mirrors',()=>{
 const tools=JSON.parse(read('frontend/site/assets/data/tools/external.json'));
 assert(tools.length>0,'Check a populated external tool catalog');
 assert.equal(new Set(tools.map(tool=>tool.title)).size,tools.length,'No duplicate external tool titles');
 for(const tool of tools){
  const url=new URL(tool.icon_url);assert.equal(url.protocol,'https:');
  assert(!/(^|\.)(google|gstatic|googleusercontent)\.com$/.test(url.hostname),tool.title+' cannot depend on Google');
 }
 assert(!read('frontend/site/layouts/partials/tool-card.html').includes('google.com'),'Templates do not reinstate the old source');
});
test('page-history chevrons are registered in both static and live icon systems',()=>{
 assert(read('frontend/site/layouts/partials/icons.html').includes('eq $name "chevron-left"'));
 assert(read('frontend/site/static/js/icon-system.js').includes("'chevron-left': svg('<path d=\"m15 5-7 7 7 7\"/>'"));
 for(const file of ['frontend/site/layouts/partials/back-icon.html','frontend/site/layouts/partials/notices/archive.html','frontend/site/layouts/friends/memories.html'])assert(read(file).includes('"chevron-left"'));
 for(const name of ['random-number','gacha','snake','2048','reaction-test','flappy-bird','typing-practice','focus-timer']){const template=read('frontend/site/layouts/tools/'+name+'.html');assert(template.includes('data-tool-back-surface'));assert(template.indexOf('data-tool-back-surface')<template.indexOf('partial "back-icon.html"'),'Return belongs inside the actual panel: '+name);}
 const audio=read('frontend/site/layouts/tools/audio-visualizer.html');assert(audio.includes('href="/tools/" data-av-return'));assert(audio.includes('"chevron-left"'));assert(!audio.includes('data-back-icon'),'Studio return targets tools rather than unrelated page history');
 for(const file of ['frontend/admin/templates/upload.html','frontend/admin/templates/request_password.html']){assert(read(file).includes('m15 5-7 7 7 7'));assert(!read(file).includes('M8.5 12H21'));}
 assert(read('frontend/site/static/js/page-transition-system.js').includes("'pageLayout', 'pageScene'"),'AJAX shell owns scene marker changes');
 assert(read('frontend/site/static/css/site-navigation-overrides.css').includes(':not(.dark):not([data-page-kind="home"]) .modern-site-header .header-icons'),'Shared light-mode fallback cannot override the white home icons');
});
