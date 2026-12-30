// Run against the read-only TestCreatorCenterVisualPreview fixture.
const assert = require('node:assert/strict');
const {launch} = require('./helpers/interaction-fixture.cjs');
const origin = process.env.BLOG_EDITOR_PREVIEW || 'http://127.0.0.1:8091';
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname));

async function check(browser, width, role, lang) {
  const context = await browser.newContext({viewport:{width,height:800},hasTouch:width<901,reducedMotion:'reduce'});
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(lang => localStorage.setItem('songline-language', lang), lang);
  await page.goto(origin + '/write/articles/new?role=' + role);
  if (lang === 'en') await page.waitForFunction(() => document.documentElement.lang === 'en');
  const settings = page.locator('#editorOptions'), toggle = page.locator('.editor-settings-toggle');
  const body = page.locator('#md'), preview = page.locator('#preview');
  await page.evaluate(() => {
    window.submissions = [];
    document.querySelector('#article-form').addEventListener('submit', event => {
      event.preventDefault();
      window.submissions.push(Object.fromEntries(new FormData(event.target, event.submitter)));
    }, true);
  });
  assert.equal(await page.locator('.editor-heading a').getAttribute('href'),
    '/write/#manuscripts');
  assert.equal(await settings.isVisible(), width > 900);
  if (width <= 900) await toggle.click();
  assert.equal(await page.locator('[name=slug]').count(),0);
  const tags=page.locator('#articleTags');
  await tags.fill('linux，LINUX、C++');
  assert.deepEqual(await page.locator('.tag-selected button').allTextContents(),['Linux ×','C++ ×']);
  await page.locator('.tag-selected button').last().click();
  await tags.fill('系统');
  await page.locator('.tag-suggestions button').first().click();
  await tags.fill('新标签');
  await tags.press('Enter');
  assert.equal(await page.locator('[name=tags]').inputValue(),'Linux, 系统设计, 新标签');
  await settings.locator('[name=summary]').fill('Summary');
  await settings.locator('.advanced-options summary').click();
  await settings.locator('[data-cover-path-editor]').fill('');
  assert(await settings.locator('#coverCropOpen').isDisabled());
  await settings.locator('.media-picker-disclosure summary').click();
  const option = settings.locator('.cover-option').first();
  const cover = await option.getAttribute('data-cover');
  await option.click();
  assert.equal(await settings.locator('[data-cover-path-editor]').inputValue(), cover);
  assert(await settings.locator('#coverCropOpen').isEnabled());
  await toggle.click();
  assert(await settings.isHidden());
  await body.fill('## Hello');
  assert.equal(await preview.innerHTML(), '');
  await page.locator('[data-writing-mode=preview]').click();
  assert.equal(await preview.locator('h2').innerText(), 'Hello');
  await page.keyboard.press('Control+s');
  const [saved] = await page.evaluate(() => window.submissions);
  assert.equal(saved.intent, 'save');
  assert.equal(saved.summary, 'Summary');
  assert.equal(saved.tags,'Linux, 系统设计, 新标签');
  assert.equal(saved.cover, cover);
  assert.equal(saved.body, '## Hello');
  const action = role === 'admin' ? 'publish' : 'submit';
  await page.locator('button[value=' + action + ']').click();
  assert.deepEqual(await page.evaluate(() => window.submissions.map(s => s.intent)), ['save',action]);
  await page.locator('#mdImport').setInputFiles({
    name:'example.md',mimeType:'text/markdown',buffer:Buffer.from('## Imported\n\n' + 'Example\n\n'.repeat(120))
  });
  await page.waitForFunction(() => document.querySelector('#preview h2')?.innerText === 'Imported');
  await page.evaluate(() => window.scrollTo(0,1400));
  assert(await page.evaluate(() => {
    const controls = document.querySelector('.editor-heading').getBoundingClientRect();
    const toolbar = document.querySelector('.writing-toolbar').getBoundingClientRect();
    return window.scrollY > 1000 && controls.top >= 0 && toolbar.top >= controls.bottom && toolbar.bottom < innerHeight;
  }), 'long previews keep the edit switch and publishing actions accessible');
  await page.locator('[data-writing-mode=edit]').click();
  await body.fill('');
  await page.locator('[data-writing-mode=preview]').click();
  await page.locator('button[value=save]').click();
  assert(await body.isVisible(), 'an invalid body returns to edit mode');
  assert.equal(await page.evaluate(() => window.submissions.length), 2);
  assert(await page.evaluate(() => {
    const bar = document.querySelector('.editor-actions').getBoundingClientRect();
    return bar.right <= innerWidth && bar.left >= document.querySelector('.editor-heading a').getBoundingClientRect().right;
  }), 'all publishing actions fit the screen');
  assert.deepEqual(errors, []);
  if(role === 'admin'){
    await page.goto(origin+'/write/articles/new?role=admin&from=reviews&error=duplicate&field=tags');
    assert.equal(await page.locator('.editor-heading a').getAttribute('href'),'/write/admin#reviews');
    const tagInput = page.locator('#articleTags');
    assert(await tagInput.isVisible());
    assert.equal(await tagInput.getAttribute('aria-invalid'),'true');
    assert(await page.locator('#article-form').evaluate(form=>form.hasUnsavedChanges()));
    await tagInput.fill('corrected');
    assert.equal(await tagInput.getAttribute('aria-invalid'),null);
    assert.deepEqual(errors, []);
  }
  console.log('PASS editor',width,role,lang);
  await context.close();
}

(async () => {
  const browser = await launch();
  try {
    await check(browser,1440,'owner','zh');
    await check(browser,901,'user','en');
    await check(browser,390,'user','zh');
    await check(browser,320,'admin','en');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
