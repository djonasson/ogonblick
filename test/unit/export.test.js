const { test } = require('node:test');
const assert = require('node:assert/strict');
const { exportText } = require('../../src/export');
const i18n = require('../../src/i18n');

const task = (o) => ({ id: 1, title: 'T', priority: 3, due: null, status: 'open', notes: '', created_at: '2030-01-01T00:00:00.000Z', done_at: null, ...o });
const tr = (...a) => { i18n.setLanguage('en'); return i18n.tr(...a); };

test('JSON export is the task list as it is', () => {
  const tasks = [task({ title: 'Ünïcode "quoted"' })];
  assert.deepEqual(JSON.parse(exportText(tasks, 'json', tr)), tasks);
});

test('Markdown export lists open tasks by priority, with deadlines and indented notes', () => {
  const md = exportText([
    task({ title: 'Low one', priority: 4 }),
    task({ title: 'Urgent one', priority: 1, due: '2030-02-03T09:30', notes: '- a\n- b' }),
    task({ title: 'Finished', priority: 1, status: 'done' }),
    task({ title: 'Unsorted one', priority: 0 }),
  ], 'md', tr);
  assert.equal(md, '# Tasks\n\n## Urgent\n- [ ] Urgent one (due 2030-02-03 09:30)\n    - a\n    - b\n\n## Low\n- [ ] Low one\n\n## Unsorted\n- [ ] Unsorted one\n');
});

test('Markdown export uses the chosen language', () => {
  i18n.setLanguage('it');
  assert.match(exportText([task({ priority: 1, due: '2030-02-03' })], 'md', i18n.tr), /^# Attività\n\n## Urgente\n- \[ \] T \(scadenza 2030-02-03\)/);
  i18n.setLanguage('en');
});

const cells = (csv) => csv.split('\r\n').map((l) => l);
test('CSV export: header, byte order mark, quoting', () => {
  const csv = exportText([task({ title: 'Say "hi", now', notes: 'two\nlines' })], 'csv', tr);
  assert.ok(csv.startsWith('﻿id,title,priority,due,status,notes,created_at,done_at\r\n'));
  assert.equal(cells(csv)[1], '"1","Say ""hi"", now","3","","open","two\nlines","2030-01-01T00:00:00.000Z",""');
  assert.equal(cells(csv).length, 2, 'a line break inside a cell stays inside its quotes');
});

test('CSV export never lets a value start a formula, however the cell gets split', () => {
  const guarded = {
    '=1+1': "'=1+1", '+1': "'+1", '-1': "'-1", '@SUM(A1)': "'@SUM(A1)", ' =1': " '=1",
    'a;=cmd|x': "a;'=cmd|x", 'a,-b': "a,'-b", 'x;"=1+1': 'x;""\'=1+1', '"=1': '""\'=1',
    '\n\n=1': "\n\n'=1", '\r\n=1': "\r\n'=1", ';\n=1': ";\n'=1", ',\t=1': ",\t'=1",
    'plain, text': 'plain, text', '2030-01-02': '2030-01-02', 'a-b': 'a-b', 'e=mc2': 'e=mc2',
  };
  for (const [value, expected] of Object.entries(guarded)) {
    const line = exportText([task({ title: value })], 'csv', tr).split('\r\n').slice(1).join('\r\n');
    assert.ok(line.startsWith(`"1","${expected}","3"`), `${JSON.stringify(value)} -> ${line}`);
  }
});
