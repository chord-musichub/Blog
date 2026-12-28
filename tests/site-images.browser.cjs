// Run with the read-only creator center fixture. Upload responses use existing local artwork.
const assert=require('node:assert/strict');
const {launch}=require('./helpers/interaction-fixture.cjs');
const icon='/uploads/admin/logo/main_logo.png', art='/uploads/admin/background/web-v1/qiandai_background.webp';
(async()=>{
 const b=await launch();
 try{for (const width of [1440,390,320,768,1191]){
  const p=await b.newPage({viewport:{width,height:960}});
  p.setDefaultTimeout(4500);
  const errors=[], uploads=[], crops=[];
  const cropped={};
  p.on('pageerror',e=>errors.push(e.message));
  if(width===320||width===1191) await p.addInitScript(()=>{localStorage.setItem('songline-language','en');localStorage.setItem('songline-theme','dark')});
  await p.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.hostname!=='127.0.0.1')return route.abort();
   if(u.pathname==='/bad.png')return route.fulfill({status:404});
   if(cropped[u.pathname]) return route.fulfill(cropped[u.pathname]);
   if(r.method()==='GET')return route.continue();
   if(u.pathname==='/write/admin/media'&&u.searchParams.get('action')==='media-crop'){
    assert.equal(u.searchParams.get('library'),'admin');
    const form=await new Response(r.postDataBuffer(),{headers:{'content-type':r.headers()['content-type']}}).formData();
    const file=form.get('crop'), variant=form.get('variant');
    const path='/uploads/admin/site/example-'+variant+(file.type==='image/png'?'.png':'.webp');
    cropped[path]={contentType:file.type,body:Buffer.from(await file.arrayBuffer())};
    crops.push([form.get('source'),variant,file.type]);
    return route.fulfill({json:{ok:true,path}});
   }
   if(u.pathname==='/write/admin/media'&&u.searchParams.get('action')==='cover-upload'){
    const category=r.postDataBuffer().toString().match(/name="category"\r\n\r\n([^\r]+)/)?.[1];
    uploads.push(category);
    return route.fulfill({json:{ok:true,path:category==='site'?icon:art}});
   }
   return route.abort()
  });
  await p.goto('http://127.0.0.1:8091/write/admin/site');
  const field=name=>p.locator('[name="'+name+'"]');
  const upload=name=>p.locator('[data-cover-target="#'+name+'"]').setInputFiles({name:'example.png',mimeType:'image/png',buffer:Buffer.from('mock')});
  const src=key=>p.locator('[data-preview-'+key+']').getAttribute('src');
  const waitImage=(key,path)=>p.waitForFunction(([key,path])=>{const img=document.querySelector('[data-preview-'+key+']');return !img.hidden && img.src.endsWith(path) && img.naturalWidth>0},[key,path]);
  await p.locator('.site-previews').waitFor();
  await field('favicon').fill('/bad.png');
  await p.locator('[data-icon-error]').waitFor();
  await upload('favicon');
  await waitImage('icon',icon+'?preview=160');
  assert.equal(await src('thumbnail'),null);
  await upload('share_image');
  await waitImage('thumbnail',art);
  assert.deepEqual(await p.locator('[data-preview-icon]').evaluate(n=>[n.offsetWidth,n.offsetHeight]),[18,18]);
  assert(await p.locator('[data-preview-thumbnail]').evaluate(n=>n.offsetWidth>=64 && n.offsetWidth===n.offsetHeight));
  assert.deepEqual(uploads,['site','articles']);
  assert.equal(await src('image'),await src('thumbnail'));
  assert.equal(await field('favicon').inputValue(),icon);
  await field('public_origin').fill('https://blog.example.org');
  await p.evaluate(()=>document.fonts.ready);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
  for(const [name,source,w,h] of [['favicon',icon,512,512],['share_image',art,1200,630]]){
    const open=p.locator('[data-crop-source="#'+name+'"]');
    const canvas=p.locator('#coverCropDialog[open] canvas');
    await open.click();
    await canvas.waitFor();
    assert.deepEqual(await canvas.evaluate(n=>[n.width,n.height]),[w,h]);
    const box=await canvas.boundingBox();
    assert(Math.abs(box.width/box.height-w/h)<0.02);
    assert(await p.locator('#coverCropDialog').evaluate(n=>n.scrollWidth<=n.clientWidth));
    await p.locator('#coverCropZoom').press('End');
    await p.locator('dialog button[value=cancel]').click();
    assert.equal(await field(name).inputValue(),source);
    await open.click();
    await canvas.waitFor();
    assert.equal(await p.inputValue('#coverCropZoom'),'1');
    await p.click('#coverCropSave');
    await canvas.waitFor({state:'hidden'});
    const saved=await field(name).inputValue();
    assert.notEqual(saved,source);
    await waitImage(name==='favicon'?'icon':'thumbnail',saved+(name==='favicon'?'?preview=160':''));
    assert.deepEqual(await p.evaluate(async path=>{
      const img=new Image();img.src=path;await img.decode();return [img.naturalWidth,img.naturalHeight];
    },saved),[w,h]);
    if(name==='favicon') assert.equal(await field('share_image').inputValue(),art);
  }
  assert.deepEqual(crops,[[icon,'1x1','image/png'],[art,'40x21','image/webp']]);
  const savedArt=await field('share_image').inputValue();
  await field('favicon').fill('/uploads/admin/logo/bilibili.png');
  await waitImage('icon','bilibili.png?preview=160');
  assert.equal(await field('share_image').inputValue(),savedArt);
  await field('share_image').fill('');
  await p.locator('[data-preview-thumbnail]').waitFor({state:'hidden'});
  assert.equal(await src('image'),null);
  assert((await src('icon')).endsWith('bilibili.png?preview=160'));
  assert.deepEqual(errors,[]);
  console.log('PASS', width);
  await p.close();
 }}finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
