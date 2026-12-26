// Use an isolated Hugo fixture so the slow response is entirely under test control.
const assert = require('node:assert/strict');
const {fixture, launch, ready} = require('./helpers/interaction-fixture.cjs');
const source = process.env.BLOG_MAP_BUILD;
assert(source, 'Provide BLOG_MAP_BUILD containing public/');

async function check(browser, width) {
  const f = await fixture(browser, source, {width});
  const {page} = f;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  try {
    await ready(page, f.origin, '/posts/');
    await page.route('**/tools/', async route => {
      await pending;
      await route.continue();
    });
    const epoch = await page.evaluate(() => {
      window.navigationDone = SonglinePageTransition.navigateLink('/tools/');
      return performance.timeOrigin;
    });
    const overlay = page.locator('body > .songline-page-transition-overlay');
    const states = () => overlay.evaluate(node => Array.from(
      node.querySelectorAll('.songline-transition-orbit'), orbit => getComputedStyle(orbit).animationPlayState
    ));
    await page.waitForSelector('body > .songline-page-transition-overlay.is-covering');
    assert.deepEqual(await states(), Array(3).fill('paused'), 'No hidden loader during cover');
    await page.waitForSelector('body > .songline-page-transition-overlay.is-loader-visible');
    assert.deepEqual(await states(), Array(3).fill('running'), 'A real wait shows all rings');
    release();
    await page.waitForSelector('body > .songline-page-transition-overlay.is-leaving');
    assert.deepEqual(await states(), Array(3).fill('paused'), 'The loader stops during reveal');
    await page.evaluate(() => window.navigationDone);
    assert.equal(await overlay.count(), 0);
    assert.equal(new URL(page.url()).pathname, '/tools/');

    // CSS transitions can be disabled by an extension or stylesheet override.
    await page.addStyleTag({content:'.songline-page-transition-overlay{transition:none!important}'});
    await page.evaluate(() => SonglinePageTransition.navigateLink('/posts/'));
    assert.equal(await overlay.count(), 0);
    assert.equal(await page.evaluate(() => performance.timeOrigin), epoch);
    assert.equal(new URL(page.url()).pathname, '/posts/');
    assert.deepEqual(f.errors, []);
    console.log('PASS loader visibility and transition fallback', width);
  } finally {
    release();
    await f.close();
  }
}

(async () => {
  const browser = await launch();
  try { for(const width of [390,1440]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
