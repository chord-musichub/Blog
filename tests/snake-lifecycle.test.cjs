const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Run the real controller and particle renderer against a deterministic clock.
// Canvas calls are inert, sound is disabled, and all scores stay in memory.
function fixture() {
  const window = new EventTarget(), document = new EventTarget();
  const frames = new Map(), polls = new Map(), scores = [];
  let requests = 0;
  let now = 1000, next = 0, state, callbacks = 0, paints = 0;
  const noop = () => {};
  const ctx = new Proxy({
    createLinearGradient:() => ({addColorStop:noop}),
    fillRect:() => paints++
  }, {get:(obj, key) => obj[key] || noop});
  const node = () => Object.assign(new EventTarget(), {
    dataset:{}, classList:{add:noop, remove:noop, toggle:noop}, setAttribute:noop
  });
  const start = node(), pause = node(), game = node();
  const elements = {
    '[data-snake-start]':start, '[data-snake-pause]':pause,
    '[data-snake-canvas]':Object.assign(node(), {width:480,height:480,getContext:() => ctx}),
    '[data-snake-score]':node(), '[data-snake-best]':node(), '[data-snake-sound]':node()
  };
  game.querySelector = name => elements[name] || null;
  game.querySelectorAll = () => [];
  document.querySelector = name => name === '[data-snake-game]' ? game : null;
  document.body = {classList:{contains:() => false}};
  document.documentElement = {getAttribute:() => null};
  document.hidden = false;
  window.SonglineRuntime = {storage:{getItem:() => null, setItem:noop}};
  window.SonglineCreateSnakeLeaderboard = () => ({
    fetchTopScores:async () => { requests++; }, syncLocalBest:noop, recordTopScore:value => scores.push(value)
  });
  window.setTimeout = noop;
  window.setInterval = fn => { polls.set(++next, fn); return next; };
  window.clearInterval = id => polls.delete(id);
  const context = vm.createContext({
    window, document, performance:{now:() => now},
    requestAnimationFrame:fn => { frames.set(++next, fn); return next; },
    cancelAnimationFrame:id => frames.delete(id)
  });
  function load(file) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../frontend/site/static/js/tools', file), 'utf8'), context);
  }
  load('snake-renderer.js');
  const createRenderer = window.SonglineCreateSnakeRenderer;
  window.SonglineCreateSnakeRenderer = options => {
    state = options.getState;
    return createRenderer(options);
  };
  load('snake.js');
  window.SonglineInitSnake(document);
  function frame(ms = 16) {
    now += ms;
    for (const [id, fn] of [...frames]) {
      frames.delete(id);
      callbacks++;
      fn(now);
    }
  }
  return {
    frames, state, scores, frame, polls, requests:() => requests,
    rescan:() => window.SonglineInitSnake(document),
    start:() => start.dispatchEvent(new Event('click')),
    pause:() => pause.dispatchEvent(new Event('click')),
    hide:value => { document.hidden = value; document.dispatchEvent(new Event('visibilitychange')); },
    page:type => window.dispatchEvent(Object.assign(new Event(type), {persisted:true})),
    help:open => game.dispatchEvent(Object.assign(new Event('songline:tool-help-change'), {detail:{open}})),
    wait:ms => { now += ms; },
    calls:() => callbacks, paints:() => paints,
    score:() => elements['[data-snake-score]'].textContent
  };
}

test('snake reads scores once per entry and suspends polling outside the visible page', () => {
  const f = fixture();
  f.rescan();
  f.page('pageshow');
  assert.equal(f.requests(), 1);
  assert.equal(f.polls.size, 1);
  f.hide(true);
  assert.equal(f.polls.size, 0);
  f.page('pagehide');
  f.hide(false);
  assert.equal(f.polls.size, 0);
  f.page('pageshow');
  f.rescan();
  assert.equal(f.requests(), 2);
  assert.equal(f.polls.size, 1);
  f.page('songline:page-transition-start');
  assert.equal(f.polls.size, 0);
});

test('snake waits without frames, resumes just one loop and releases it on departure', () => {
  const f = fixture();
  for (let i = 0; i < 120; i++) f.frame();
  assert.equal(f.calls(), 0);
  assert.equal(f.paints(), 1);
  f.start();
  f.start();
  assert.equal(f.frames.size, 1);
  f.pause();
  for (let i = 0; i < 120; i++) f.frame();
  assert.equal(f.calls(), 0);
  f.pause();
  f.help(true);
  assert.equal(f.frames.size, 0);
  f.help(false);
  assert.equal(f.frames.size, 1);
  f.page('songline:page-transition-start');
  f.hide(false);
  f.page('pageshow');
  assert.equal(f.frames.size, 0);
});

test('restoring a hidden or cached snake game never replays time away', () => {
  const f = fixture();
  f.start();
  f.state().foods.length = 0;
  f.frame(60);
  f.hide(true);
  assert.equal(f.frames.size, 0);
  f.wait(60000);
  f.hide(false);
  f.hide(false);
  assert.equal(f.frames.size, 1);
  f.frame(65);
  assert.equal(f.state().snake[0].x, 10);
  f.frame(1);
  assert.equal(f.state().snake[0].x, 11);
  f.page('pagehide');
  assert.equal(f.frames.size, 0);
  f.wait(60000);
  f.page('pageshow');
  f.frame(126);
  assert.equal(f.state().snake[0].x, 12);
});

test('particles finish after pause or game over, then no frames are scheduled', () => {
  for (const end of ['pause', 'collision']) {
    const f = fixture();
    f.start();
    f.state().foods.splice(0, Infinity, {x:11,y:9,type:'normal'});
    const beforeStep = f.paints();
    f.frame(126);
    assert.equal(f.paints() - beforeStep, 1, 'movement and particles share the same paint');
    assert.equal(f.score(), '10');
    assert.equal(f.state().particles.length, 8);
    if (end === 'pause') f.pause();
    else {
      f.state().walls.push({x:12,y:9});
      f.frame(126);
      assert.equal(f.state().dead, true);
      assert.deepEqual(f.scores, [10]);
    }
    assert.equal(f.frames.size, 1);
    f.hide(true);
    assert.equal(f.frames.size, 0);
    f.hide(false);
    const paints = f.paints();
    for (let i = 0; i < 50; i++) f.frame();
    assert(f.paints() > paints);
    assert.equal(f.state().particles.length, 0);
    assert.equal(f.frames.size, 0);
    assert.equal(f.state().snake[0].x, 11);
    assert.equal(f.score(), '10');
    f.start();
    assert.equal(f.frames.size, 1);
    assert.equal(f.score(), '0');
  }
});
