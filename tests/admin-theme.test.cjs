const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const head = fs.readFileSync('frontend/admin/templates/admin_shared.html', 'utf8');
const themeScript = fs.readFileSync('frontend/admin/static/admin-theme.js', 'utf8');
const earlyScripts = [...head.slice(0, head.indexOf('creator-center.css')).matchAll(/<script>([\s\S]*?)<\/script>/g)];

function fixture(stored, legacy, denied = false) {
  const values = new Map([['songline-theme', stored], ['gexian-admin-theme', legacy]]);
  const writes = [];
  const localStorage = {
    getItem(key) {
      if (denied) throw Error('denied');
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      writes.push([key, value]);
      if (denied) throw Error('denied');
      values.set(key, value);
    },
  };
  const classes = () => ({
    add(name) { this[name] = true; },
    toggle(name, on) { this[name] = on; },
  });
  const root = {
    dataset: {}, classList: classes(),
    setAttribute(key, value) { if (key === 'data-admin-theme') this.dataset.adminTheme = value; },
  };
  const button = {
    classList: classes(), closest: () => button,
    setAttribute(key, value) { this[key] = value; },
  };
  const events = {};
  const document = {
    documentElement: root, body: {classList: classes()}, readyState: 'complete',
    querySelector: selector => selector === '[data-admin-theme-toggle]' ? button : null,
    querySelectorAll: selector => selector === '[data-admin-theme-toggle]' ? [button] : [],
    addEventListener(name, fn) { events[name] = fn; },
  };
  const context = vm.createContext({document, localStorage});
  for (const [, script] of earlyScripts) vm.runInContext(script, context);
  const beforeCSS = root.dataset.adminTheme;
  vm.runInContext(themeScript, context);
  return {beforeCSS, root, button, writes, values, click: () => events.click({target: button})};
}

test('admin pages resolve the theme before CSS and never save an implicit preference', () => {
  for (const [stored, legacy, expected] of [
    [null, null, 'light'], ['invalid', 'invalid', 'light'], [null, 'dark', 'dark'],
    ['invalid', 'dark', 'dark'], ['light', 'dark', 'light'], ['dark', 'light', 'dark'],
  ]) {
    const {beforeCSS, root, button, writes} = fixture(stored, legacy);
    assert.equal(beforeCSS, expected);
    assert.equal(root.dataset.adminTheme, expected);
    assert.equal(root.classList['admin-dark-root'], expected === 'dark');
    assert.match(button.innerHTML, expected === 'dark' ? /moon-icon/ : /sun-icon/);
    assert.deepEqual(writes, []);
  }
});

test('only an explicit admin theme change updates the shared and legacy preferences', () => {
  const {click, values, root} = fixture(null, 'dark');
  for (const next of ['light', 'dark']) {
    click();
    assert.equal(root.dataset.adminTheme, next);
    assert.equal(values.get('songline-theme'), next);
    assert.equal(values.get('gexian-admin-theme'), next);
  }
});

test('admin theme still toggles both ways when storage is blocked', () => {
  const {beforeCSS, root, writes, click} = fixture('dark', 'dark', true);
  assert.equal(beforeCSS, 'light');
  assert.deepEqual(writes, []);
  click();
  assert.equal(root.dataset.adminTheme, 'dark');
  click();
  assert.equal(root.dataset.adminTheme, 'light');
});
