// SQLite storage using Node's built-in driver (no native build step).
const { DatabaseSync } = require('node:sqlite');

let db;

function close() { if (db) { db.close(); db = null; } }

function open(file) {
  close();
  db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = DELETE; -- a single file, safe to keep in a synced folder
    CREATE TABLE IF NOT EXISTS tasks (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      title           TEXT NOT NULL,
      notes           TEXT NOT NULL DEFAULT '',
      raw_text        TEXT,                        -- what was originally said or typed
      priority        INTEGER NOT NULL DEFAULT 0,  -- 0 unsorted, 1 urgent, 2 high, 3 normal, 4 low
      priority_reason TEXT NOT NULL DEFAULT '',
      priority_manual INTEGER NOT NULL DEFAULT 0,  -- 1 = set by the user, AI must not override
      due             TEXT,                        -- deadline: YYYY-MM-DD or YYYY-MM-DDTHH:MM (local time)
      status          TEXT NOT NULL DEFAULT 'open',-- open | done
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL,
      done_at         TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_board ON tasks (status, priority, created_at);
  `);
}

const now = () => new Date().toISOString();
const get = (id) => db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);

function list() {
  return db.prepare(`
    SELECT * FROM tasks
    ORDER BY status = 'done', CASE priority WHEN 0 THEN 5 ELSE priority END,
             due IS NULL, due, created_at DESC`).all();
}

function add({ title, raw, priority = 0, reason = '', due = null, manual = false }) {
  const t = now();
  const r = db.prepare(`INSERT INTO tasks (title, raw_text, priority, priority_reason, priority_manual, due, created_at, updated_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(title, raw ?? title, priority, reason, manual ? 1 : 0, due, t, t);
  return get(Number(r.lastInsertRowid));
}

const EDITABLE = ['title', 'notes', 'priority', 'priority_reason', 'priority_manual', 'due', 'status'];

// Test helper: pretend a task was completed at another time.
function setDoneAt(id, iso) { db.prepare('UPDATE tasks SET done_at = ? WHERE id = ?').run(iso, id); }

function update(id, patch) {
  const keys = Object.keys(patch).filter((k) => EDITABLE.includes(k));
  if (!keys.length) return get(id);
  const vals = keys.map((k) => patch[k]);
  let sql = `UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ?`;
  vals.push(now());
  if (patch.status) { sql += ', done_at = ?'; vals.push(patch.status === 'done' ? now() : null); }
  db.prepare(sql + ' WHERE id = ?').run(...vals, id);
  return get(id);
}

function remove(id) { db.prepare('DELETE FROM tasks WHERE id = ?').run(id); }

// Moves the tasks created in another database file since `sinceIso` into the open one.
// Used after working on the default database while the configured folder was unavailable.
function importSince(file, sinceIso) {
  const other = new DatabaseSync(file);
  try {
    const cols = ['title', 'notes', 'raw_text', 'priority', 'priority_reason', 'priority_manual', 'due', 'status', 'created_at', 'updated_at', 'done_at'];
    const insert = db.prepare(`INSERT INTO tasks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
    const rows = other.prepare('SELECT * FROM tasks WHERE created_at >= ?').all(sinceIso);
    for (const row of rows) {
      insert.run(...cols.map((c) => row[c]));
      other.prepare('DELETE FROM tasks WHERE id = ?').run(row.id);
    }
    return rows.length;
  } finally { other.close(); }
}

module.exports = { open, close, setDoneAt, importSince, list, get, add, update, remove };
