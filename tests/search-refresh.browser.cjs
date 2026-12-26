// BLOG_UI_BUILD points to an isolated Hugo public/ directory. All requests stay local.
const assert = require('node:assert/strict');
const {launch} = require('./helpers/interaction-fixture.cjs');
const {offlineSite} = require('./helpers/offline-site.cjs');
const base = 'http://search-refresh.test';

async function audit(browser, build, width, baseline) {
  const context = await browser.newContext({
    viewport:{width, height:900}, hasTouch:width < 981, isMobile:width < 981
  });
  try {
    await context.route('**/*', offlineSite({base, build}));
    await context.addInitScript(() => {
      localStorage.setItem('songline-privacy-v1', JSON.stringify({version:1, statistics:false, expires:Date.now()+86400000}));
      window.searchFades = [];
      document.addEventListener('animationstart', event => {
        if (event.animationName === 'songline-search-enter') searchFades.push('in');
      });
      document.addEventListener('transitionrun', event => {
        if (event.propertyName === 'opacity' && event.target.matches('.search-refresh-overlay:not(.is-active)')) searchFades.push('out');
      });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/tools/');
    await page.evaluate(() => SonglinePageModules.ready(document));
    await page.waitForFunction(() => !document.documentElement.classList.contains('is-scene-preparing'));
    const input = page.locator('[data-tools-search]');
    const overlay = page.locator('.search-refresh-overlay');
    await input.fill('2048');
    await input.press('Enter');
    await page.waitForFunction(() => {
      const node = document.querySelector('.search-refresh-overlay.is-active');
      return node && getComputedStyle(node).opacity === '1';
    });
    assert.equal(await overlay.locator('.search-refresh-ring').evaluate(el => el.getAnimations().length), 1);
    if(!baseline) assert.equal(await overlay.locator('.search-refresh-card').evaluate(el => getComputedStyle(el).backdropFilter), 'none');
    // Reopen during the fade. The previous deadline must not remove the new message.
    await page.waitForFunction(() => document.querySelector('.search-refresh-overlay:not(.is-active)'));
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) SonglineSearchRefresh('筛选中');
      SonglineSearchRefresh('已重置');
    });
    await page.waitForTimeout(300);
    assert.equal(await overlay.count(), 1);
    assert.equal(await overlay.locator('.search-refresh-text').innerText(), '已重置');
    assert.equal(await overlay.evaluate(el => getComputedStyle(el).opacity), '1');
    await page.waitForTimeout(550);
    const idle = await page.evaluate(() => ({
      overlays:document.querySelectorAll('.search-refresh-overlay').length,
      spins:document.getAnimations().filter(a => a.animationName === 'songline-search-spin' && a.playState === 'running').length
    }));
    await input.press('Escape');
    assert.equal(await overlay.count(), 1);
    const onDeparture = await page.evaluate(() => {
      window.searchNavigation = SonglinePageTransition.navigateLink('/tools/random-number/');
      return document.querySelectorAll('.search-refresh-overlay').length;
    });
    await page.evaluate(() => searchNavigation);
    assert.equal(new URL(page.url()).pathname, '/tools/random-number/');
    const remaining = await overlay.count();
    const visibleLabel = await overlay.locator('.search-refresh-text').isVisible();
    console.log({width, baseline, idle, onDeparture, remaining, visibleLabel});
    if (!baseline) {
      assert.deepEqual(idle, {overlays:0, spins:0});
      assert.equal(onDeparture, 0);
      assert.equal(remaining, 0);
      assert.deepEqual(await page.evaluate(() => searchFades.slice(0, 2)), ['in', 'out']);
      await page.evaluate(() => SonglinePageTransition.navigateLink('/tools/'));
      await input.press('Enter');
      assert.equal(await overlay.count(), 1);
      await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true})));
      assert.equal(await overlay.count(), 0);
      await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true})));
      await page.emulateMedia({reducedMotion:'reduce'});
      await input.press('Enter');
      assert.equal(await overlay.count(), 0);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

(async () => {
  const {BLOG_UI_BASELINE, BLOG_UI_BUILD} = process.env;
  assert(BLOG_UI_BUILD || BLOG_UI_BASELINE, 'Provide an isolated Hugo build');
  const browser = await launch();
  try {
    for (const width of [1440, 390]) {
      if (BLOG_UI_BASELINE) await audit(browser, BLOG_UI_BASELINE, width, true);
      if (BLOG_UI_BUILD) await audit(browser, BLOG_UI_BUILD, width, false);
    }
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
