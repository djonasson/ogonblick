const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const i18n = require('../../src/i18n');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
// The overlay's texts live in a browser script: run it in a sandbox to get at the table.
const uiStrings = vm.runInNewContext(read('ui/i18n.js') + '\n;STRINGS', { document: { documentElement: {}, querySelectorAll: () => [] } });
const mainStrings = vm.runInNewContext(read('src/i18n.js').replace('module.exports', 'out') + '\n;STRINGS', { out: {} });

test('tr fills in variables, falls back to English and then to the key', () => {
  i18n.setLanguage('en');
  assert.equal(i18n.tr('export.due', { due: 'Friday' }), 'due Friday');
  assert.equal(i18n.tr('export.due'), 'due ');
  assert.equal(i18n.tr('no.such.key'), 'no.such.key');
  i18n.setLanguage('it');
  assert.equal(i18n.tr('cancel'), 'Annulla');
  i18n.setLanguage('xx');
  assert.equal(i18n.tr('cancel'), 'Cancel', 'an unknown language means English');
  i18n.setLanguage('en');
});

test('the same languages everywhere: main process, overlay and the Settings list', () => {
  assert.deepEqual(Object.keys(uiStrings).sort(), [...i18n.LANGUAGES].sort());
  const options = [...read('ui/index.html').matchAll(/<select name="language"[\s\S]*?<\/select>/g)][0][0];
  assert.deepEqual([...options.matchAll(/value="(\w+)"/g)].map((m) => m[1]).sort(), [...i18n.LANGUAGES].sort());
});

for (const [name, table] of [['main process', mainStrings], ['overlay', uiStrings]]) {
  test(`${name}: every language has every text, with the same variables`, () => {
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    for (const [lang, texts] of Object.entries(table)) {
      assert.deepEqual(Object.keys(texts).sort(), Object.keys(table.en).sort(), `${lang} has other keys than en`);
      for (const [key, text] of Object.entries(texts)) {
        assert.ok(text.trim(), `${lang} ${key} is empty`);
        assert.equal(vars(text), vars(table.en[key]), `${lang} ${key} uses other variables`);
      }
    }
  });
}

test('every text the overlay asks for exists', () => {
  const used = new Set();
  for (const m of read('ui/index.html').matchAll(/data-i18n(?:-title|-placeholder)?="([\w.]+)"/g)) used.add(m[1]);
  for (const m of read('ui/app.js').matchAll(/\btr\(\s*'([\w.]+)'/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !k.endsWith('.') && !(k in uiStrings.en));   // 'prio.' + n is built at run time
  assert.deepEqual(missing, []);
  for (const m of read('src/main.js').matchAll(/\btr\(\s*'([\w.]+)'/g)) assert.ok(m[1].endsWith('.') || m[1] in mainStrings.en, `main process text ${m[1]}`);
});
