// Use the isolated Hugo fixture. No real messages, scores or external requests.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {launch, ready} = require('./helpers/interaction-fixture.cjs');
const {offlineSite} = require('./helpers/offline-site.cjs');
const build = path.resolve(process.env.BLOG_UI_BUILD || 'build/public');
const base = 'http://loading.test';

async function check(browser, width, reduced) {
  const context = await browser.newContext({
    viewport:{width, height:900}, reducedMotion:reduced ? 'reduce' : 'no-preference'
  });
  const requests = [], errors = [];
  try {
    const respond = offlineSite({base, build});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      requests.push(url.pathname + url.search);
      return respond(route);
    });
    await context.addInitScript(() => {
      localStorage.setItem('songline-theme', 'dark');
      sessionStorage.setItem('songline-home-boot-v21.4', '1');
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    await ready(page, base, '/');
    const bundles = {
      'site-base':['foundation','site','site-modern'],
      'site-touch':['touch-layout','privacy'],
      'site-controls':['back-controls','i18n']
    };
    const paths = requests.map(url => new URL(url, base).pathname);
    for (const [bundle, parts] of Object.entries(bundles)) {
      const links = paths.filter(url => url.startsWith(`/css/${bundle}.`));
      assert.equal(links.length, 1, bundle);
      const css = parts.map(name => {
        const file = `/css/${name}.css`;
        assert(!paths.includes(file), `${file} should not load separately`);
        return fs.readFileSync(path.join(build, file), 'utf8');
      });
      assert(fs.readFileSync(path.join(build, links[0]), 'utf8') === css.join('\n'), `${bundle} preserves cascade order`);
    }
    assert(requests.includes('/uploads/admin/friends/snowMan.png?preview=320'));
    assert(!requests.includes('/uploads/admin/friends/snowMan.png'));
    assert(requests.includes('/uploads/admin/article/article_default.png?preview=640'));
    assert(!requests.includes('/uploads/admin/article/article_default.png'));
    const backgrounds = () => requests.filter(url => url.startsWith('/uploads/admin/background/'));
    assert.deepEqual([...new Set(backgrounds())], ['/uploads/admin/background/web-v1/qiandai-background-black.webp']);
    const parallax = () => requests.filter(url => url.startsWith('/js/pages/home/scene-parallax.js?'));
    assert.equal(parallax().length, 0, 'Compact or reduced-motion entry skips parallax');
    await page.setViewportSize({width:1440, height:900});
    await page.emulateMedia({reducedMotion:'no-preference'});
    const active = () => document.querySelector('.site-bg-layer').style.willChange === 'transform';
    await page.waitForFunction(active);
    assert.equal(parallax().length, 1);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(() => !document.querySelector('.site-bg-layer').style.willChange);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForFunction(active);
    assert.equal(parallax().length, 1, 'Existing parallax code is reused');
    const petStates = () => page.locator('[data-desktop-pet]').evaluate(pet =>
      pet.getAnimations({subtree:true}).filter(a => a.animationName?.startsWith('songlineDesktopPet')).map(a => a.playState));
    assert.deepEqual(await petStates(), ['running', 'running']);
    await page.evaluate(() => document.querySelector('[data-home-panel-goto]').click());
    assert.deepEqual(await petStates(), ['paused', 'paused']);
    await page.evaluate(() => document.querySelector('[data-home-panel-return]').click());
    assert.deepEqual(await petStates(), ['running', 'running']);
    const homeTitle = await page.title();
    const shareImage = page.locator('meta[property="og:image"]');
    if (await shareImage.count()) {
      assert.doesNotMatch(await shareImage.getAttribute('content'), /article_default\.png$/, 'Placeholder is not a share image');
    }
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'), homeTitle);
    await page.evaluate(() => SonglinePageTransition.navigateLink('/friends/three/'));
    assert.notEqual(await page.title(), homeTitle);
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'), await page.title());
    assert.equal(await page.locator('meta[name="twitter:description"]').getAttribute('content'),
      await page.locator('meta[name="description"]').getAttribute('content'));
    assert.equal(await page.locator('head script[type="application/ld+json"][data-page-meta]').count(), 0);
    const canonical = page.locator('link[rel=canonical]');
    if (await canonical.count()) {
      assert.equal(new URL(await canonical.getAttribute('href')).pathname, '/friends/three/');
      assert.match(await page.locator('meta[property="og:image"]').getAttribute('content'), /three-cover\.png$/);
    }
    assert.equal(new URL(page.url()).pathname, '/friends/three/');
    assert(requests.includes('/uploads/admin/friends/profiles/three-cover.png?preview=1280'));
    assert(requests.includes('/uploads/admin/friends/profiles/three-avatar.jpg?preview=640'));
    assert(!requests.some(url => /three-(cover\.png|avatar\.jpg)$/.test(url)));
    await page.setViewportSize({width, height:900});
    const filters = await page.locator('.friend-detail-hero, .article-list > .card').evaluateAll(cards =>
      cards.map(card => getComputedStyle(card).backdropFilter));
    assert(filters.length >= 2 && filters.every(value => value === 'none'), 'Profile cards reuse the soft scene without filtering each row');
    assert.match(await page.locator('.friend-cover-bg').evaluate(cover => getComputedStyle(cover).filter), /blur\(/);
    assert.equal(await page.locator('[data-songline-transition-preload]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS home image requests, conditional parallax, profile previews', width);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await launch();
  try {
    await check(browser, 390, false);
    await check(browser, 1440, true);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
