// BLOG_READER_SOURCE points at the Hugo fixture prepared by prepare-interaction-build.cjs.
const assert = require('node:assert/strict');
const {launch, fixture, ready} = require('./helpers/interaction-fixture.cjs');
const source = process.env.BLOG_READER_SOURCE;
assert(source, 'Provide BLOG_READER_SOURCE with a fresh public/ build');

async function check(browser, width) {
  const f = await fixture(browser, source, {width, reduced:true});
  const {page} = f;
  try {
    await ready(page, f.origin, '/posts/linux-note/');
    await page.evaluate(async () => {
      const reader = document.querySelector('[data-article-renderer]');
      await reader.songlineRenderReady;
      reader.innerHTML = Array.from({length:240}, (_, i) => '<h2>长文 ' + i + '</h2><p>正文</p>').join('');
      SonglineReading.buildToc(reader, document.querySelector('.article-toc .toc-body'));
      window.dispatchEvent(new Event('songline:article-toc-ready'));
    });
    const links = page.locator('.mobile-toc-item');
    assert.equal(await links.count(), 0, 'No mobile heading copies before opening the drawer');
    await page.evaluate(() => scrollTo({top:document.documentElement.scrollHeight, behavior:'instant'}));
    await page.waitForFunction(() => document.querySelector('.back-to-top-button.show') &&
      !document.querySelector('.scroll-to-bottom-button.show'));
    await page.evaluate(() => {
      const late = document.createElement('div');
      late.style.height = '2000px';
      document.querySelector('[data-article-renderer]').appendChild(late);
    });
    await page.waitForFunction(() => document.querySelector('.scroll-to-bottom-button.show'));
    if(width < 981) {
      const fab = page.locator('#songline-mobile-toc-fab');
      await fab.click();
      const drawer = page.locator('#songline-mobile-toc-drawer');
      assert.equal(await drawer.evaluate(node => getComputedStyle(node).backdropFilter), 'none',
        'Scrolling the contents of the directory should not require another backdrop blur');
      assert.equal(await links.count(), 240);
      const matched = await links.nth(123).elementHandle();
      const input = page.locator('[data-mobile-toc-search]');
      await input.fill('长文 123');
      assert.equal(await links.count(), 1);
      assert(await links.first().evaluate((node, old) => node === old, matched), 'Filtering reuses the original link');
      await matched.dispose();
      await page.evaluate(() => SonglinePageModules.ready(document));
      assert.equal(await links.count(), 1, 'Repeated module scan preserves search');
      await input.fill('');
      const refreshed = await links.first().elementHandle();
      await input.fill('no-match');
      assert.equal(await links.count(), 0);
      await page.keyboard.press('Escape');
      await fab.click();
      assert.equal(await links.count(), 240);
      assert(await links.first().evaluate((node, old) => node === old, refreshed), 'Filtering and reopening reuse the links');
      await refreshed.dispose();
      await links.nth(12).click();
      await page.waitForFunction(() => decodeURIComponent(location.hash) === '#长文-12');
      assert.equal(await fab.getAttribute('aria-expanded'), 'false');
    }
    await page.evaluate(() => SonglinePageTransition.navigateLink('/tools/'));
    assert.equal(await page.locator('.songline-reading-float-button, [data-mobile-toc-ui]').count(), 0);
    assert.deepEqual(f.errors, []);
    console.log('PASS reader resize, lazy directory, filtering, anchor jump, departure', width);
  } finally {
    await f.close();
  }
}

(async () => {
  const browser = await launch();
  try {
    for (const width of [390, 1440]) await check(browser, width);
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode=1;});
