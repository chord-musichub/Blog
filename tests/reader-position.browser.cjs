// Run against the public fixture from prepare-interaction-build.cjs.
const assert = require('node:assert/strict');
const {launch, fixture, ready} = require('./helpers/interaction-fixture.cjs');
const source = process.env.BLOG_READER_SOURCE;
const text = Array.from({length:60}, (_, i) =>
  '#'.repeat(i % 3 + 1) + ' 阅读章节 ' + i +
  (i === 43 ? ' · 检查目录中长标题换行时指示线和背景是否同步' : '') +
  '\n\n' + '这是一段用于检查目录跟随效果的正文。'.repeat(18)
).join('\n\n');

async function check(browser, width, preview) {
  const f = await fixture(browser, source, {width, theme:width === 1440 ? 'light' : 'dark', reduced:width === 1024});
  const {page} = f;
  const mobile = width <= 980;
  try {
    if(width === 1024) await page.setViewportSize({width, height:500});
    await ready(page, f.origin, preview ? '/tools/markdown-previewer/' : '/posts/linux-note/');
    if(preview) {
      await page.locator('[data-md-file]').setInputFiles({name:'预览.md', mimeType:'text/markdown', buffer:Buffer.from(text)});
    } else {
      await page.evaluate(async text => {
        const reader = document.querySelector('[data-article-renderer]');
        await reader.songlineRenderReady;
        reader.innerHTML = SonglineMarkdown.render(text);
        SonglineReading.buildToc(reader, document.querySelector('.toc-body'));
        window.dispatchEvent(new Event('songline:article-toc-ready'));
      }, text);
    }
    await page.waitForFunction(() => document.querySelectorAll('.toc-tree a').length === 60);
    const toggle = page.locator(mobile ? '.mobile-toc-fab' : '.toc-head');
    const current = '[aria-current="location"]';
    async function jump(i) {
      return page.evaluate(i => {
        const link = document.querySelectorAll('.toc-tree a')[i];
        SonglineScrollToArticleHeading(link.getAttribute('href'), true);
        return scrollY;
      }, i);
    }
    async function expectSection(i, y) {
      await page.waitForFunction(({i, mobile}) => {
        const list = document.querySelector(mobile ? '.mobile-toc-list' : '.toc-body');
        const active = list.querySelectorAll('[aria-current="location"]');
        if(active.length !== 1 || active[0].textContent !== '阅读章节 ' + i) return false;
        const row = active[0].getBoundingClientRect(), box = list.getBoundingClientRect();
        return row.top >= box.top - 1 && row.bottom <= box.bottom + 1;
      }, {i, mobile}, {timeout:4000});
      assert.equal(await page.evaluate(() => scrollY), y, 'Following the current row never scrolls the page');
    }

    const position = await jump(42);
    if(mobile) {
      assert.equal(await page.locator('.toc-body ' + current).count(), 0);
      await toggle.click();
    }
    await expectSection(42, position);
    // Small movements and reversals must move one persistent marker even
    // when the current heading does not change. Measure the rendered result.
    const marker = await page.locator('.toc-progress-marker').elementHandle();
    const distance = await page.evaluate(() => {
      const headings = document.querySelectorAll('.article-reader :is(h1,h2,h3)');
      return headings[43].getBoundingClientRect().top - headings[42].getBoundingClientRect().top;
    });
    const contour = await marker.evaluate(node => {
      const list = node.parentElement;
      const guide = list.querySelector('.toc-progress-track path').getAttribute('d');
      const wash = list.querySelector('.toc-progress-wash');
      return guide.includes(' C') && node.querySelector('path').getAttribute('d') === guide &&
        getComputedStyle(wash).clipPath.startsWith('path(');
    });
    assert(contour, 'Guide, stroke and wash follow the nested heading contour');
    for(const fraction of [0.05, 0.5, 0.92, 0.2, 0]) {
      await page.evaluate(top => scrollTo({top, behavior:'instant'}), position + distance * fraction);
      await page.waitForFunction(({marker, fraction}) => {
        if(!marker.isConnected) return false;
        const links = marker.parentElement.querySelectorAll('a');
        const center = node => {
          const box = node.getBoundingClientRect();
          return box.top + box.height / 2;
        };
        const expected = center(links[42]) + (center(links[43]) - center(links[42])) * fraction;
        const band = marker.parentElement.querySelector('.toc-progress-wash > span');
        const clip = getComputedStyle(marker).clipPath.split(' round')[0].match(/[-.\d]+px/g);
        if(!clip || !band || !links[42].hasAttribute('aria-current')) return false;
        const inset = clip.map(parseFloat);
        const strokeCenter = center(marker) + (inset[0] - (inset[2] ?? inset[0])) / 2;
        const h = links[42].getBoundingClientRect().height;
        const expectedHeight = h + (links[43].getBoundingClientRect().height - h) * fraction;
        return Math.abs(strokeCenter - expected) < 0.5 && Math.abs(center(band) - expected) < 0.5 &&
          Math.abs(band.getBoundingClientRect().height - expectedHeight) < 0.6;
      }, {marker, fraction}, {timeout:2500});
    }
    await marker.dispose();
    for(const button of await page.locator('.songline-reading-float-button').all()) {
      if(mobile) assert.equal(await button.isVisible(), false, 'The drawer takes precedence over floating buttons');
      else {
        const control = await button.boundingBox(), main = await page.locator('main.container').boundingBox();
        assert(control && control.x >= 0 && control.x + control.width <= main.x, 'Button stays in the left gutter');
      }
    }
    if(mobile) {
      const search = page.locator('[data-mobile-toc-search]');
      await search.fill('章节 12');
      assert.equal(await page.locator('.toc-progress-marker, .toc-progress-wash').count(), 0);
      assert.equal(await page.locator('.mobile-toc-list ' + current).count(), 0);
      await search.fill('');
      await expectSection(42, position);
      await page.keyboard.press('Escape');
    } else {
      // Scroll normally across a chapter boundary, without a link or hash change.
      const previous = await page.evaluate(() => {
        scrollBy({top:-160, behavior:'instant'});
        return scrollY;
      });
      await expectSection(41, previous);
      await expectSection(15, await jump(15));
      await toggle.click();
    }
    assert.equal(await page.locator('.toc-progress-track, .toc-progress-marker, .toc-progress-wash').count(), 0, 'A closed directory releases all progress layers');
    const next = await jump(36);
    assert.equal(await page.locator('.toc-body ' + current + ', .mobile-toc-list ' + current).count(), 0);
    await toggle.click();
    await expectSection(36, next);
    if(!mobile) {
      // Content loaded above the viewport moves every heading.
      await page.evaluate(() => {
        document.documentElement.style.overflowAnchor = 'none';
        const gap = document.createElement('div');
        gap.style.height = '180px';
        document.querySelector('.article-reader').prepend(gap);
      });
      await expectSection(35, next);
      await expectSection(59, await page.evaluate(() => {
        scrollTo({top:document.documentElement.scrollHeight, behavior:'instant'});
        return scrollY;
      }));
    }
    assert.deepEqual(f.errors, []);
    console.log('PASS current section, toggle, follow and controls', width, preview ? 'preview' : 'article');
  } finally { await f.close(); }
}

(async () => {
  const browser = await launch();
  try {
    for(const width of [1440, 1024, 390]) for(const preview of [false, true]) await check(browser, width, preview);
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode=1;});
