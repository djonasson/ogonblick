const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const db = require('../../src/db');

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-db-')); db.open(path.join(dir, 'tasks.db')); });
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('a new task gets defaults, and what was said is kept', () => {
  const t = db.add({ title: 'Write report' });
  assert.equal(t.title, 'Write report');
  assert.equal(t.raw_text, 'Write report');
  assert.deepEqual([t.priority, t.priority_manual, t.status, t.notes, t.due, t.done_at], [0, 0, 'open', '', null, null]);
  const said = db.add({ title: 'Call Anna', raw: 'uh call anna', priority: 2, reason: 'soon', due: '2030-01-02T09:30', manual: true });
  assert.deepEqual([said.raw_text, said.priority, said.priority_reason, said.due, said.priority_manual], ['uh call anna', 2, 'soon', '2030-01-02T09:30', 1]);
  assert.deepEqual(db.get(said.id), said);
});

test('the list is ordered: open before done, by priority with unsorted last, then by deadline', () => {
  const add = (title, priority, due) => db.add({ title, priority, due });
  add('unsorted', 0); add('low', 4); add('urgent late', 1, '2030-05-01'); add('urgent soon', 1, '2030-01-01');
  add('urgent no date', 1); add('normal', 3);
  const done = add('done urgent', 1);
  db.update(done.id, { status: 'done' });
  assert.deepEqual(db.list().map((t) => t.title),
    ['urgent soon', 'urgent late', 'urgent no date', 'normal', 'low', 'unsorted', 'done urgent']);
});

test('update changes only editable fields and tracks completion time', () => {
  const t = db.add({ title: 'A' });
  const u = db.update(t.id, { title: 'B', notes: 'n', id: 99, created_at: 'x', raw_text: 'hack' });
  assert.deepEqual([u.id, u.title, u.notes, u.created_at, u.raw_text], [t.id, 'B', 'n', t.created_at, 'A']);
  assert.deepEqual(db.update(t.id, { nothing: 1 }), u, 'a patch without editable fields changes nothing');
  const done = db.update(t.id, { status: 'done' });
  assert.equal(done.status, 'done');
  assert.ok(!Number.isNaN(Date.parse(done.done_at)));
  assert.equal(db.update(t.id, { status: 'open' }).done_at, null);
});

test('setDoneAt and remove', () => {
  const t = db.add({ title: 'A' });
  db.update(t.id, { status: 'done' });
  db.setDoneAt(t.id, '2020-01-01T00:00:00.000Z');
  assert.equal(db.get(t.id).done_at, '2020-01-01T00:00:00.000Z');
  db.remove(t.id);
  assert.equal(db.get(t.id), undefined);
  assert.deepEqual(db.list(), []);
});

test('tasks survive closing and reopening the file, as a single file', () => {
  db.add({ title: 'Keep me' });
  db.open(path.join(dir, 'tasks.db'));
  assert.deepEqual(db.list().map((t) => t.title), ['Keep me']);
  assert.deepEqual(fs.readdirSync(dir), ['tasks.db']);
});

test('importSince moves the tasks created since a moment from another database', () => {
  const other = path.join(dir, 'other.db');
  db.open(other);
  const old = db.add({ title: 'old' });
  const since = new Date(Date.parse(old.created_at) + 1).toISOString();
  while (new Date().toISOString() < since) { /* wait for the clock to pass */ }
  const fresh = db.add({ title: 'new', priority: 2, due: '2030-01-01', raw: 'said new' });
  db.update(fresh.id, { notes: 'note', status: 'done' });
  db.open(path.join(dir, 'tasks.db'));
  db.add({ title: 'already here' });
  assert.equal(db.importSince(other, since), 1);
  const moved = db.list().find((t) => t.title === 'new');
  assert.deepEqual([moved.priority, moved.due, moved.raw_text, moved.notes, moved.status], [2, '2030-01-01', 'said new', 'note', 'done']);
  assert.equal(db.list().length, 2);
  db.open(other);
  assert.deepEqual(db.list().map((t) => t.title), ['old'], 'moved tasks leave the other database');
});
