// Uses the opt-in read-only creator fixture; intercepts every POST locally.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.CREATOR_TEST_URL || 'http://127.0.0.1:8091';

(async()=>{
 const browser=await chromium.launch(process.env.BLOG_BROWSER_PATH ? {executablePath:process.env.BLOG_BROWSER_PATH} : {headless:true,channel:'msedge'});
 try {
  for(const width of [1440,390,320]) {
   const page=await browser.newPage({viewport:{width,height:900}});
   page.setDefaultTimeout(5000);
   const errors=[]; page.on('pageerror',e=>errors.push(e.message));
   const posts=[];
   await page.route('**/*',route=>{
    if(route.request().method()!=='POST') return route.continue();
    posts.push(route.request());
    const action = new URL(route.request().url()).searchParams.get('action');
    if(action?.startsWith('upload-')) return route.fulfill({json:{ok:true,id:'pending-upload',location:'/write/admin/media?msg=uploaded'}});
    if(action==='media-crop') return route.fulfill({json:{ok:true,path:'/uploads/songline/cropped.webp'}});
    return route.fulfill({contentType:'text/html',body:'Category form captured without changing any data.'});
   });
   await page.route('**/uploads/songline/markdown.png',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#294766"/></svg>'}));
   await page.goto(base+'/write/admin/media?role=user');
   assert.equal(await page.locator('.media-library-switch').count(),0,'no scope switch for ordinary members');
   await page.goto(base+'/write/admin/media?role=owner');
   await page.keyboard.press('/');
   assert(await page.locator('#mediaSearch').evaluate(field=>field===document.activeElement));
   assert.equal(await page.locator('.media-library-switch a').getAttribute('href'),'/write/admin/media?library=admin');
   const item=page.locator('[data-media-item]').first();
   const upload=page.locator('.media-upload-form');
   const file={name:'new.png',mimeType:'image/png',buffer:Buffer.from('fixture')};
   assert.equal(await upload.isVisible(),false);
   const chooser=page.waitForEvent('filechooser');
   await page.locator('.media-upload-trigger').click();
   await (await chooser).setFiles(file);
   await page.waitForFunction(()=>document.querySelector('[data-upload-message]').textContent.includes('预上传完成'));
   assert(await upload.isVisible());
   assert.equal(await upload.locator('[data-upload-percent]').textContent(),'100%');
   assert((await upload.locator('progress').boundingBox()).width>100);
   assert.equal(await upload.locator('.media-name-field').textContent(),file.name);
   await Promise.all([page.waitForRequest(r=>r.url().includes('action=upload-cancel')),upload.locator('[data-upload-cancel]').click()]);
   assert.equal(await upload.isVisible(),false);
   assert.equal(await page.locator('[name=media]').inputValue(),'');
   await page.locator('#mediaFilter').selectOption('general');
   await page.locator('#mediaSearch').fill('回忆');
   assert.equal(await item.isVisible(),false,'irrelevant category choices do not contaminate search');
   assert(await page.locator('#mediaSearchEmpty').isVisible());
   await page.locator('#mediaSearch').fill('通用素材');
   assert(await item.isVisible(),'search matches saved category');
   await page.locator('#mediaSearch').fill('markdown');
   assert(await item.isVisible(),'search matches filename');
   await page.locator('#mediaSearch').fill('');
   const before=await item.boundingBox();
   await item.locator('.media-crop-button').click();
   await page.locator('#coverCropDialog[open]').waitFor();
   await page.keyboard.press('Escape');
   await page.locator('#coverCropDialog').waitFor({state:'hidden'});
   await item.locator('.media-manage').click();
   const dialog=page.locator('#mediaManage');
   const select=dialog.locator('.media-category-form select');
   assert.equal(await select.inputValue(),'general','current category is selected');
   assert.equal(await dialog.locator('[name=new_name]').inputValue(),'markdown.png');
   assert.deepEqual(await dialog.locator('[name=old_path]').evaluateAll(nodes=>nodes.map(n=>n.value)),Array(3).fill('/uploads/songline/markdown.png'));
   await select.selectOption('memories');
   page.once('dialog',message=>message.dismiss());
   await dialog.locator('.media-delete-form button').click();
   assert(!posts.some(r=>r.postData()?.includes('action=delete')),'delete cancellation sends no request');
   await page.keyboard.press('Escape');
   assert.equal(await dialog.isVisible(),false);
   assert.deepEqual(await item.boundingBox(),before,'management does not stretch or reflow cards');
   await item.locator('.media-manage').click();
   assert.equal(await select.inputValue(),'general','reopening restores the saved category');
   await select.selectOption('memories');
   for(const locator of [select,dialog.locator('.media-category-form button')]) {
    const box=await locator.boundingBox();
    assert(box.x>=0 && box.x+box.width<=width+1,`classification control clipped at ${width}: ${JSON.stringify(box)}`);
   }
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   fs.mkdirSync('local-only/media-library',{recursive:true});
   await page.screenshot({path:`local-only/media-library/${width}.png`,fullPage:true});
   await Promise.all([page.waitForURL('**/write/admin/media'),dialog.locator('.media-category-form button').click()]);
   await page.waitForFunction(()=>document.body.textContent.includes('Category form captured'));
   const form=new URLSearchParams(posts.at(-1).postData());
   assert.equal(form.get('action'),'categorize');
   assert.equal(form.get('category'),'memories');
   assert.equal(form.get('old_path'),'/uploads/songline/markdown.png');
   await page.goto(base+'/write/admin/media');
   await page.locator('[name=media]').setInputFiles(file);
   await upload.locator('[name=category]').selectOption('memories');
   assert.equal(await upload.locator('[name=filename]').count(),0);
   await Promise.all([page.waitForURL('**/write/admin/media?msg=uploaded'),upload.locator('[type=submit]').click()]);
   const confirmation = new URLSearchParams(posts.find(r=>r.url().includes('action=upload-confirm')).postData());
   assert.equal(confirmation.get('filename'),null);
   assert.equal(confirmation.get('category'),'memories');
   assert.deepEqual(errors,[]);
   console.log(`PASS ${width}: scope, upload, cancel, search, crop, classification, delete confirmation, responsive layout (POST intercepted)`);
   await page.close();
  }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
