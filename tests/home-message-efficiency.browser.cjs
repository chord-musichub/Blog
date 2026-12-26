// Offline fixture with a full board. No messages or avatars leave the test.
const assert = require('node:assert/strict');
const path = require('node:path');
const {launch, ready} = require('./helpers/interaction-fixture.cjs');
const {offlineSite} = require('./helpers/offline-site.cjs');
const base = 'http://message-board.test';
const build = path.resolve(process.env.BLOG_UI_BUILD || 'build/public');

async function check(browser, width) {
  const context = await browser.newContext({
    viewport:{width, height:900}, hasTouch:width < 981, isMobile:width < 981, reducedMotion:'reduce'
  });
  try {
    const messages = Array.from({length:240}, (_, i) => ({
      id:String(i), name:'访客' + i, content:'**留言** ' + i, created_at:'2026-10-08T01:00:00Z',
      avatar:i ? 'https://avatars.test/' + i : '/uploads/admin/friends/user-null.png'
    }));
    await context.route('**/*', offlineSite({base, build, api:{messages, items:[], scores:[], views:1}}));
    await context.addInitScript(() => {
      localStorage.setItem('songline-privacy-v1', JSON.stringify({version:1, statistics:false, expires:Date.now()+86400000}));
      sessionStorage.setItem('songline-home-boot-v21.4', '1');
      let hidden = false;
      Object.defineProperty(document, 'hidden', {get:() => hidden});
      window.setHidden = value => {
        hidden = value;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      // Track outstanding long board timers after each GET settles, including
      // any one-second polling fallback that wakes a hidden panel.
      const schedule = window.setTimeout, cancel = window.clearTimeout;
      window.boardTimers = new Set();
      window.carouselTimers = new Set();
      window.setTimeout = function(fn, delay, ...args) {
        if (delay < 1000) return schedule(fn, delay, ...args);
        const stack = new Error().stack;
        const timers = stack.includes('/message-board.js') ? boardTimers : stack.includes('/recommendations.js') ? carouselTimers : null;
        if (!timers) return schedule(fn, delay, ...args);
        const id = schedule(() => { timers.delete(id); fn(...args); }, delay);
        timers.add(id);
        return id;
      };
      window.clearTimeout = id => { boardTimers.delete(id); carouselTimers.delete(id); cancel(id); };
    });
    const page = await context.newPage(), errors = [], avatars = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      if (/avatars\.test|user-null\.png/.test(req.url())) avatars.push(req.url());
    });
    await ready(page, base, '/');
    await page.waitForFunction(() => document.querySelector('[data-home-message-stat-count]').textContent === '240' && boardTimers.size === 1);
    const rows = page.locator('[data-home-message-entry]');
    const terminalBlur = () => page.locator('.songline-terminal-frame').evaluate(node => getComputedStyle(node).backdropFilter);
    const originalBlur = await terminalBlur();
    if (width === 390) assert.match(originalBlur, /blur\(/, 'The home terminal keeps its outer glass');
    assert.equal(await rows.count(), 0);
    assert.equal(await page.locator('[data-home-message-focus]').count(), 0);
    assert.deepEqual(avatars, []);
    assert.match(await page.locator('[data-home-message-ticker-text]').textContent(), /访客\d+：留言 \d+/);
    if (width === 390) {
      await page.emulateMedia({reducedMotion:'no-preference'});
      await page.setViewportSize({width, height:420});
      const running = () => page.locator('[data-desktop-pet]').evaluate(el =>
        el.getAnimations({subtree:true}).filter(a => a.animationName?.startsWith('songlineDesktopPet') && a.playState === 'running').length);
      const pet = page.locator('[data-desktop-pet]');
      const box = await pet.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2);
      assert(await pet.evaluate(el => el.classList.contains('is-dragging')));
      for (let i = 0; i < 3; i++) {
        await page.evaluate(() => scrollTo({top:document.body.scrollHeight, behavior:'instant'}));
        await page.waitForFunction(() => document.querySelector('[data-home-recommendations]').getBoundingClientRect().bottom < 0 &&
          !carouselTimers.size && !boardTimers.size && document.querySelector('[data-desktop-pet]').classList.contains('is-paused'));
        assert.equal(await running(), 0);
        if (i === 0) {
          assert(!await pet.evaluate(el => el.classList.contains('is-dragging') || el.classList.contains('is-returning')));
          await page.mouse.up();
        }
        await page.evaluate(() => scrollTo({top:0, behavior:'instant'}));
        await page.waitForFunction(() => carouselTimers.size === 1 && boardTimers.size === 1 &&
          !document.querySelector('[data-desktop-pet]').classList.contains('is-paused'));
        assert.equal(await running(), 2);
      }
      await page.setViewportSize({width, height:900});
      await page.emulateMedia({reducedMotion:'reduce'});
    }
    await page.evaluate(() => setHidden(true));
    assert.equal(await page.evaluate(() => boardTimers.size), 0);
    await page.evaluate(() => setHidden(false));
    await page.waitForFunction(() => boardTimers.size === 1);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', {persisted:true})));
    assert.equal(await page.evaluate(() => boardTimers.size), 0);
    await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true})));
    await page.waitForFunction(() => boardTimers.size === 1);

    // Rapid close must cancel the remaining batches. The next opening may
    // reuse the first batch, even when the background refresh has completed.
    const batch = await page.evaluate(() => {
      document.querySelector('[data-home-panel-goto]').click();
      window.firstEntry = document.querySelector('[data-home-message-entry]');
      document.querySelector('[data-home-panel-return]').click();
      return document.querySelectorAll('[data-home-message-entry]').length;
    });
    assert(batch > 0 && batch < messages.length);
    await page.waitForFunction(() => document.querySelector('[data-home-message-load-status]').hidden && boardTimers.size === 1);
    assert.equal(await rows.count(), batch);
    // The dialog obscures the list. Freeze its next batch until Escape,
    // including when the opening GET finishes while the dialog is visible.
    const coveredCount = await page.evaluate(() => {
      document.querySelector('[data-home-panel-goto]').click();
      document.querySelector('[data-home-message-entry]').click();
      return document.querySelectorAll('[data-home-message-entry]').length;
    });
    await page.waitForFunction(() => document.querySelector('[data-home-message-load-status]').hidden);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await rows.count(), coveredCount);
    assert(coveredCount > 0 && coveredCount < messages.length);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelectorAll('[data-home-message-entry]').length === 240 && document.querySelector('[data-home-message-load-status]').hidden);
    assert.equal(await page.evaluate(() => boardTimers.size), 0);
    assert(await rows.first().evaluate(node => node === firstEntry));
    assert.match(await rows.first().locator('img').getAttribute('src'), /user-null\.png\?preview=160$/);
    assert.equal(await rows.last().locator('img').getAttribute('src'), messages.at(-1).avatar);
    assert(avatars.length < messages.length, 'Distant avatars remain lazy');

    await rows.first().press('Enter');
    const dialog = page.locator('[data-home-message-focus]');
    assert(await dialog.isVisible());
    assert.equal(await terminalBlur(), 'none', 'The dialog takes over the blur from the covered terminal');
    assert.match(await dialog.evaluate(node => getComputedStyle(node).backdropFilter), /blur\(/);
    await page.keyboard.press('Escape');
    assert(await rows.first().evaluate(node => node === document.activeElement));
    assert.equal(await terminalBlur(), width === 390 ? 'none' : originalBlur);
    await page.locator('[data-home-message-compose-open]').click();
    if (width === 390) assert.equal(await terminalBlur(), 'none', 'The mobile editor uses the paper surface');
    await page.locator('[data-home-message-form] textarea').fill('**预览测试**');
    const preview = page.locator('[data-home-message-preview]');
    assert.equal(await preview.textContent(), '');
    await page.locator('[data-home-message-preview-toggle]').click();
    assert.equal(await preview.locator('strong').textContent(), '预览测试');
    await page.locator('[data-home-message-compose-cancel]').click();
    await page.locator('[data-home-panel-return]').click();
    assert.equal(await terminalBlur(), originalBlur, 'Closing the board restores the home terminal');
    messages[0].content = '**更新后**';
    await page.locator('[data-home-panel-goto]').click();
    await page.waitForFunction(() => document.querySelector('[data-home-message-entry] strong')?.textContent === '更新后');
    await rows.first().locator('strong').click();
    assert.match(await dialog.textContent(), /更新后/);
    await page.evaluate(() => SonglinePageTransition.navigateLink('/tools/'));
    assert.equal(await dialog.count(), 0);
    assert.equal(await page.evaluate(() => boardTimers.size), 0);
    assert.equal(await page.evaluate(() => carouselTimers.size), 0);
    assert.deepEqual(errors, []);
    console.log('PASS hidden board, batched refresh, ticker suspension and modal cleanup', width);
  } finally { await context.close(); }
}

(async () => {
  const browser = await launch();
  try { for (const width of [390, 1440]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
