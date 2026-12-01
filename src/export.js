// The task list as text, for the clipboard and for export files.

// Tasks as text: a Markdown checklist of the open tasks by priority (the default), CSV or JSON.
// `tr` translates the headings.
function exportText(tasks, format, tr) {
  if (format === 'json') return JSON.stringify(tasks, null, 2);
  if (format === 'csv') {
    const cols = ['id', 'title', 'priority', 'due', 'status', 'notes', 'created_at', 'done_at'];
    // A leading = + - @ would make a spreadsheet run the cell as a formula: prefix an apostrophe.
    // The same after every separator or line break inside the value: a spreadsheet that expects
    // another separator (';' in many locales) splits the cell there and starts a new one. Spaces
    // and quotes in front of the character are skipped by some spreadsheets, so they do not hide it.
    const cell = (v) => `"${String(v ?? '').replace(/(^|[;,\t\r\n])((?:[^\S\t\r\n]|")*)(?=[=+\-@])/g, "$1$2'").replace(/"/g, '""')}"`;
    // The byte order mark makes Excel read the file as UTF-8, so accented letters survive.
    return '\uFEFF' + [cols.join(','), ...tasks.map((t) => cols.map((c) => cell(t[c])).join(','))].join('\r\n');
  }
  let out = `# ${tr('export.heading')}\n`;
  for (const p of [1, 2, 3, 4, 0]) {
    const group = tasks.filter((t) => t.priority === p && t.status === 'open');
    if (!group.length) continue;
    out += `\n## ${tr('prio.' + p)}\n`;
    for (const t of group) {
      out += `- [ ] ${t.title}${t.due ? ` (${tr('export.due', { due: t.due.replace('T', ' ') })})` : ''}\n`;
      if (t.notes) out += t.notes.split('\n').map((l) => `    ${l}`).join('\n') + '\n';
    }
  }
  return out;
}

module.exports = { exportText };
