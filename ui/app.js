const api = window.ogonblick;
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

const input = $('task-input'), statusEl = $('status');
const dueDate = $('due-date'), dueTime = $('due-time');

input.addEventListener('keydown', (e) => {   // Enter saves, Shift+Enter makes a new line
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('capture-form').requestSubmit(); }
});

// A deadline is stored as YYYY-MM-DD, or YYYY-MM-DDTHH:MM when it has a time.
const todayIso = () => new Date().toLocaleDateString('sv-SE');
const nowIso = () => new Date().toLocaleString('sv-SE').replace(' ', 'T').slice(0, 16);
const splitDue = (due) => (due ? [due.slice(0, 10), due.slice(11, 16)] : ['', '']);
const joinDue = (date, time) => (date || time ? (date || todayIso()) + (time ? 'T' + time : '') : null);
const isOverdue = (due) => !!due && (due.length > 10 ? due < nowIso() : due < todayIso());
// A deadline as people say it: "tomorrow 12:00", "Fri 9 Jan", "3 Mar 2033" (another year).
function showDue(due) {
  const [d, t] = splitDue(due);
  const [y, m, day] = d.split('-').map(Number);
  const date = new Date(y, m - 1, day);
  const days = Math.round((date - new Date(new Date().setHours(0, 0, 0, 0))) / 86400e3);
  const name = days === 0 ? tr('due.today') : days === 1 ? tr('due.tomorrow')
    : date.toLocaleDateString(LANG, { weekday: 'short', day: 'numeric', month: 'short', ...(y !== new Date().getFullYear() && { year: 'numeric' }) });
  return t ? `${name} ${t}` : name;
}
function setFormDue(due) { [dueDate.value, dueTime.value] = splitDue(due); }

// Groups where one item is chosen (tabs, radio buttons) work as screen readers and keyboard users
// expect: Tab reaches the chosen item, the arrow keys move the choice.
const choices = (group) => [...group.querySelectorAll('[role=tab], [role=radio]')];
function markChosen(group) {
  const list = choices(group);
  const on = list.find((b) => b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-checked') === 'true') || list[0];
  list.forEach((b) => { b.tabIndex = b === on ? 0 : -1; });
}
function roving(group, choose) {
  group.addEventListener('keydown', (e) => {
    const list = choices(group), i = list.indexOf(document.activeElement);
    const next = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[e.key];
    if (i < 0 || next === undefined) return;
    e.preventDefault();
    const target = list[(next + list.length) % list.length];
    choose(target);
    target.focus();
  });
}

// Priority choice in the capture form: Auto (0) or P1-P4.
const prioButtons = [...$('prio-pick').children];
const formPriority = () => Number(prioButtons.find((b) => b.getAttribute('aria-checked') === 'true')?.dataset.p || 0);
function setFormPriority(p) {
  prioButtons.forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.p) === p)));
  markChosen($('prio-pick'));
}
prioButtons.forEach((b) => { b.onclick = () => { setFormPriority(Number(b.dataset.p)); input.focus(); }; });
roving($('prio-pick'), (b) => setFormPriority(Number(b.dataset.p)));
markChosen($('prio-pick'));
let settings = null;

function setStatus(text, kind = '') { statusEl.textContent = text; statusEl.className = kind; }

// Errors from the main process arrive as "CODE" or "CODE:detail" (Electron puts its own words in
// front); codes with a text in i18n.js are shown in the interface language.
function errorParts(e) {
  const message = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
  const m = /^([A-Z][A-Z_]+)(?::\s?([\s\S]*))?$/.exec(message);
  return m ? { code: m[1], detail: (m[2] || '').trim() } : { code: '', detail: message };
}
function errorText(e) {
  const { code, detail } = errorParts(e);
  const text = code && tr('err.' + code, { detail });
  return code && text !== 'err.' + code ? text.trim() : detail || code;
}
// A message about something that happened, wherever the user is: the status line in the capture
// form, a line under the board's header otherwise.
let noticeTimer = null;
function notify(text, isError = true) {
  if (mode() === 'capture') return setStatus(text, isError ? 'err' : '');
  const msg = $('board-msg');
  msg.textContent = text;
  msg.className = isError ? 'err' : '';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { msg.textContent = ''; }, 6000);
}
// Runs a call to the main process; a failure is shown instead of vanishing.
async function attempt(call) {
  try { return await call(); } catch (e) { notify(errorText(e)); return undefined; }
}
function setMode(mode) {
  document.body.dataset.mode = mode;
  if (mode === 'capture') input.focus(); else { boardView = 'active'; renderBoard(); $('search').focus(); }
  $('btn-history').setAttribute('aria-pressed', String(mode === 'board' && boardView === 'history'));
}
const mode = () => document.body.dataset.mode;

// =================== capture: hold-to-talk ===================
const PARTIAL_EVERY_MS = 1400;
const MAX_RECORDING_MS = 5 * 60_000;   // a held key, or a hold whose release was missed, ends here
let rec = null;          // active recording session
let recGen = 0;          // counts recordings; a result is only used if no newer recording has started
let dictated = null;     // final transcript of the last dictation
let refined = null;      // { raw, title, priority, reason, due } accepted from Claude
let domHold = null;      // fallback hold tracking when the main process cannot see key releases
const openMic = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });

async function startRecording() {
  if (rec) return;
  const session = rec = { chunks: [], stopped: false, busy: false, partial: null, gen: ++recGen };
  dictated = refined = null;
  setStatus('');
  let stream;
  try {
    stream = await openMic();
  } catch (e) {
    rec = null;
    return setStatus(tr('mic.unavailable', { error: e.message }), 'err');
  }
  if (session.stopped) { stream.getTracks().forEach((t) => t.stop()); rec = null; return; }
  session.stream = stream;
  try {
    beginRecording(session, stream);
  } catch (e) {   // no audio device after all, or the recorder refused the format
    session.stopped = true;
    clearInterval(session.timer);
    document.body.classList.remove('recording');
    releaseMic(session);
    rec = null;
    setStatus(tr('mic.unavailable', { error: e.message }), 'err');
  }
}

function beginRecording(session, stream) {
  document.body.classList.add('recording');
  input.value = '';
  session.maxTimer = setTimeout(() => { if (rec === session) stopRecording(); }, MAX_RECORDING_MS);

  // level meter
  const ctx = session.ctx = new AudioContext();
  const analyser = ctx.createAnalyser(); analyser.fftSize = 64;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const data = new Uint8Array(analyser.frequencyBinCount), bars = [...$('bars').children];
  (function draw() {
    if (session.stopped) return;
    analyser.getByteFrequencyData(data);
    bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.max(0.12, data[2 + i * 2] / 255)})`; });
    requestAnimationFrame(draw);
  })();

  const mr = session.mr = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
  mr.ondataavailable = (e) => { if (e.data.size) session.chunks.push(e.data); };
  mr.start(250);

  // Live partial transcripts while speaking. Each pass re-reads the whole recording, so the pause
  // before the next one is at least as long as the last pass took: the speech engine then sits
  // idle about half the time and the final pass on release rarely has to queue behind a partial.
  // Cloud services get the audio once, on release: live passes would re-send the whole recording.
  if (settings?.stt.preset !== 'local') return;
  session.nextAt = performance.now() + PARTIAL_EVERY_MS;
  session.timer = setInterval(async () => {
    if (session.busy || session.stopped || !session.chunks.length || performance.now() < session.nextAt) return;
    session.busy = true;
    const started = performance.now();
    try {
      const audio = await decodeRecording(session.chunks);
      if (session.stopped) return;   // released meanwhile: the final pass takes over
      session.partial = sendForTranscription(audio).then((text) => ({ text, covered: audio.samples.length }));
      const { text } = await session.partial;
      if (!session.stopped && text) input.value = text;
    } catch {
      session.partial = null;   // the final pass on release reports any problem
    }
    session.nextAt = performance.now() + Math.min(4000, Math.max(PARTIAL_EVERY_MS, performance.now() - started));
    session.busy = false;
  }, 250);
}

// Whether a recording holds speech, and phrases speech models make up: see speech.js.
const { RATE, tailHasSpeech, isPhantom } = Speech;
const hasSpeech = (samples) => Speech.hasSpeech(samples, settings?.micLevel);

// The recording so far, both as recorded (for cloud services) and as 16 kHz mono samples
// (what local Whisper wants, and what the speech check looks at).
async function decodeRecording(chunks) {
  const recorded = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(recorded.slice(0));   // decoding consumes its buffer
  return { recorded, samples: audio.getChannelData(0) };
}

// Local speech gets the samples, a cloud service the recorded file. The main process checks that the
// page sent what the saved settings need; if the settings changed meanwhile, they are fetched again.
async function sendForTranscription({ recorded, samples }) {
  if (!hasSpeech(samples)) return '';
  const send = () => api.transcribe(settings?.stt.preset === 'local' ? { kind: 'pcm', audio: samples.buffer } : { kind: 'webm', audio: recorded });
  let text;
  try { text = await send(); } catch (e) {
    if (errorParts(e).code !== 'SETTINGS_CHANGED') throw e;
    settings = await api.getSettings();
    text = await send();
  }
  return isPhantom(text) ? '' : text;
}

let downloadShown = false;
// reason: why the fast model stands in for the accurate one, or null when it does not (any more).
const FALLBACK_TEXT = { error: 'stt.fallback', 'no-gpu': 'stt.noGpu', reboot: 'stt.reboot' };
api.onSttFallback((reason) => {
  $('speech-note').hidden = !reason;
  $('speech-note').querySelector('span').textContent = reason ? tr(FALLBACK_TEXT[reason] || 'stt.fallback') : '';
});
api.onSttProgress((pct) => {
  if (pct < 100) { downloadShown = true; setStatus(tr('stt.download', { pct }), 'busy'); }
  else if (downloadShown) { downloadShown = false; setStatus(''); }
});

async function stopRecording() {
  const session = rec;
  if (!session || session.stopped) return;
  session.stopped = true;
  clearInterval(session.timer);
  clearTimeout(session.maxTimer);
  document.body.classList.remove('recording');
  if (!session.mr) return;                       // released before the microphone opened
  try {
    // the recorder has already stopped by itself if the microphone went away
    if (session.mr.state !== 'inactive') await new Promise((res) => { session.mr.onstop = res; session.mr.stop(); });
  } finally {
    releaseMic(session);
    rec = null;
  }

  setStatus(tr('stt.transcribing'), 'busy');
  const before = input.value;                    // the last live text, or what was typed: replaced only if left alone
  let text;
  try {
    const audio = await decodeRecording(session.chunks);
    // If nothing was said after the last live pass, its text is already the final one: no second pass.
    const last = await Promise.resolve(session.partial).catch(() => null);
    const saidNothingSince = last?.text && !tailHasSpeech(audio.samples.subarray(last.covered), audio.samples);
    text = saidNothingSince ? last.text : await sendForTranscription(audio);
  } catch (e) {
    if (session.gen === recGen) setStatus(errorText(e), 'err');
    return;
  }
  if (session.gen !== recGen) return;            // a newer recording started, or the form was saved: stale
  if (input.value !== before) return setStatus('');   // typed over while transcribing: theirs wins
  if (!text) return setStatus(tr('stt.nothing'), 'err');
  input.value = dictated = text;
  input.focus();

  setStatus(tr('refine.busy'), 'busy');
  try {
    const r = await api.refine(text);
    if (session.gen !== recGen) return;
    if (input.value === text) {               // untouched while Claude was working
      input.value = r.title;
      refined = { ...r, raw: text };
      if (r.due && !dueDate.value) setFormDue(r.due);   // a deadline heard in the dictation
      const prio = formPriority() ? '' : tr('status.priority', { name: prioName(r.priority) });   // only a suggestion when left on Auto
      setStatus([prio, r.due && tr('status.due', { due: showDue(r.due) })].filter(Boolean).join(' · ') + ' — ' + tr('status.enter'));
    } else setStatus('');
  } catch (e) {
    if (session.gen === recGen && input.value === text) setStatus(`${tr('refine.failed')} ${errorText(e)}`, 'err');
  }
}

function releaseMic(session) {
  session.stream?.getTracks().forEach((t) => t.stop());
  session.ctx?.close();
}

// The overlay was closed: drop whatever is being recorded or processed, and free the microphone.
function cancelRecording() {
  recGen++;
  clearTimeout(domHold?.timer);
  domHold = null;
  setStatus('');            // also "Transcribing" or "Condensing": their results are dropped (recGen)
  const session = rec;
  if (!session) return;
  session.stopped = true;   // a microphone that is still opening is released by startRecording()
  clearInterval(session.timer);
  clearTimeout(session.maxTimer);
  document.body.classList.remove('recording');
  try { if (session.mr && session.mr.state !== 'inactive') session.mr.stop(); } catch {}
  releaseMic(session);
  if (session.mr) rec = null;
}
api.onHidden(cancelRecording);

api.onHoldRecord(startRecording);
api.onHoldEnd(stopRecording);

api.onOpen(({ mode: m, held, nativeHold, holdMs, releaseMs }) => {
  if (!held || !rec) setMode(m);
  if (m === 'capture' && !rec) setStatus('');
  if (held && !nativeHold) {
    // Fallback: this window now has focus, so it sees the keys being released.
    if (domHold) { domHold.last = Date.now(); return; }   // still the same hold
    domHold = { last: Date.now(), releaseMs, timer: setTimeout(() => { domHold.recording = true; startRecording(); watchdog(); }, holdMs) };
  }
});
// The keys still down, as seen by the main process (the auto-repeat of the shortcut).
api.onHoldPing(() => { if (domHold) domHold.last = Date.now(); });
function endDomHold() {
  if (!domHold) return;
  clearTimeout(domHold.timer);
  if (domHold.recording && rec) stopRecording();
  domHold = null;
  api.holdDone();   // the next press of the shortcut is a new one
}
function watchdog() {
  // Held keys auto-repeat; if nothing arrives for a while the keys were released before we had focus.
  if (!domHold) return;
  if (Date.now() - domHold.last > domHold.releaseMs) return endDomHold();
  setTimeout(watchdog, 200);
}
window.addEventListener('keyup', endDomHold);
window.addEventListener('blur', endDomHold);

// =================== capture: save ===================
$('capture-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = input.value.trim();
  if (!title || rec) return;
  const due = joinDue(dueDate.value, dueTime.value);   // the form wins; left blank, Claude looks for one in the text
  const priority = formPriority();   // 0 = Auto; a manual choice overrides any analysis
  const payload = { title, due, priority };
  if (refined && title === refined.title) Object.assign(payload, { raw: refined.raw, refined });
  else if (dictated && title === dictated) Object.assign(payload, { raw: dictated, rewriteTitle: true });
  else if (refined) payload.raw = refined.raw;   // the condensed title was edited: what was said is still kept
  recGen++;   // a transcription or refinement still on its way belongs to this saved task now: dropped
  const task = await attempt(() => api.addTask(payload));
  if (task === undefined) return;   // not saved: the text stays, and the status line says why
  input.value = ''; dictated = refined = null; setFormDue(null); setFormPriority(0);
  setStatus('');
  justAdded = task?.id ?? null;   // highlighted once on the board
  setMode('board');               // land on the task list instead of closing
});
input.addEventListener('input', () => { if (!rec && statusEl.className !== 'busy') setStatus(''); });

// =================== board ===================
const prioName = (p) => tr('prio.' + p);
const openRows = new Set();
let justAdded = null;   // id of the task that was just saved from the capture form
let boardDirty = false;
async function renderBoard() {
  const a = document.activeElement;   // don't rebuild the list under someone typing in it
  if (a?.closest('.task') && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'checkbox'))) { boardDirty = true; return; }
  boardDirty = false;
  const all = await attempt(() => api.listTasks());
  if (!all) return;
  const q = $('search').value.trim().toLowerCase();
  const tasks = q ? all.filter((t) => (t.title + ' ' + t.notes).toLowerCase().includes(q)) : all;
  // Done tasks leave the board for History once they are older than the configured cutoff.
  // This is worked out from each task's completion time whenever the list is drawn, so it is
  // right even if Ögonblick was not running when the cutoff passed.
  const cutoff = historyCutoff();
  const doneAt = (t) => t.done_at || t.updated_at;
  const archived = (t) => t.status === 'done' && new Date(doneAt(t)).getTime() <= cutoff;   // "immediately": done this very millisecond counts
  const open = all.filter((t) => t.status === 'open').length;
  const history = all.filter(archived).length;
  const showHistory = boardView === 'history';
  $('board-title').textContent = tr(showHistory ? 'board.history' : 'board.tasks');
  $('count').textContent = showHistory ? tr('board.countHistory', { n: history }) : tr('board.count', { open, done: all.length - open - history });
  $('history-count').textContent = history || '';
  document.body.dataset.view = boardView;   // lights up the History button while its page is open

  const groups = $('groups');
  const scroll = groups.scrollTop;
  groups.replaceChildren();
  const shown = tasks.filter((t) => archived(t) === showHistory);
  if (!shown.length) {
    const text = tr(q ? 'empty.match' : showHistory ? 'empty.history' : 'empty.board');
    groups.append(el('p', { className: 'empty', textContent: text }));
    return;
  }
  if (showHistory) {
    // newest first, one group per day of completion
    const dayName = new Intl.DateTimeFormat(LANG, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    shown.sort((a, b) => doneAt(b).localeCompare(doneAt(a)));
    const days = new Map();   // day label -> its tasks, in the sorted order
    for (const t of shown) {
      const day = dayName.format(new Date(doneAt(t)));
      if (!days.has(day)) days.set(day, []);
      days.get(day).push(t);
    }
    for (const [day, tasks] of days) addGroup(groups, day, 'var(--p0)', tasks);
  } else {
    for (const p of [1, 2, 3, 4]) addGroup(groups, prioName(p), `var(--p${p})`, shown.filter((t) => t.status === 'open' && t.priority === p));
    // Unsorted: being classified right now, or classifying failed (no Claude Code, say)
    const unsorted = shown.filter((t) => t.status === 'open' && t.priority === 0);
    addGroup(groups, tr('prio.classifying'), 'var(--p0)', unsorted.filter((t) => t.classifying));
    addGroup(groups, prioName(0), 'var(--p0)', unsorted.filter((t) => !t.classifying));
    addGroup(groups, tr('board.done'), 'var(--p0)', shown.filter((t) => t.status === 'done'));
  }
  groups.scrollTop = scroll;
}

let boardView = 'active';   // 'active' (open + recently done) or 'history'
// Tasks completed before (or at) this moment belong to History.
function historyCutoff() {
  const rule = settings?.historyAfter ?? 'midnight';
  if (rule === 'never') return 0;
  if (rule === 'midnight') return new Date().setHours(0, 0, 0, 0);   // start of today, local time
  return Date.now() - Number(rule) * 3600_000;                        // a number of hours
}
// The History button works from anywhere; pressing it again on the History page returns to the task list.
function toggleHistory() {
  const leaving = mode() === 'board' && boardView === 'history';
  document.body.dataset.mode = 'board';
  boardView = leaving ? 'active' : 'history';
  $('btn-history').setAttribute('aria-pressed', String(!leaving));
  $('groups').scrollTop = 0;
  renderBoard();
  $('search').focus();
}
$('btn-history').onclick = toggleHistory;
// Keep an open board current as time passes (midnight, or the configured delay).
setInterval(() => { if (!document.hidden && mode() === 'board') renderBoard(); }, 60_000);

function addGroup(parent, name, color, tasks) {
  if (!tasks.length) return;
  const g = el('section', { className: 'group' }, el('h2', { textContent: `${name} · ${tasks.length}` }));
  g.style.setProperty('--c', color);
  tasks.forEach((t) => g.append(taskRow(t)));
  parent.append(g);
}

function taskRow(t) {
  const save = (patch) => attempt(() => api.updateTask(t.id, patch));
  const row = el('article', { className: 'task' + (t.status === 'done' ? ' done' : '') + (openRows.has(t.id) ? ' open' : '') });
  if (t.id === justAdded) {
    row.classList.add('fresh');
    setTimeout(() => { row.scrollIntoView({ block: 'nearest' }); if (justAdded === t.id) justAdded = null; }, 0);
  }

  const check = el('input', { type: 'checkbox', checked: t.status === 'done', title: tr('task.done') });
  check.onchange = () => save({ status: check.checked ? 'done' : 'open' });

  const title = el('textarea', { className: 'title', rows: 1, value: t.title, spellcheck: false });   // wraps long titles
  title.onchange = () => { if (title.value.trim()) save({ title: title.value.trim() }); else title.value = t.title; };
  title.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } };

  const [d0, t0] = splitDue(t.due);
  const late = isOverdue(t.due) && t.status === 'open' ? ' overdue' : '';
  const due = el('input', { type: 'date', className: 'due' + late, value: d0, title: tr('due.date') });
  const dueAt = el('input', { type: 'time', className: 'due time' + late, value: t0, title: tr('due.time') });
  if (!d0) due.classList.add('unset');
  if (!t0) dueAt.classList.add('unset');
  due.onchange = dueAt.onchange = () => save({ due: joinDue(due.value, dueAt.value) });

  const tools = el('div', { className: 'tools' });
  for (const p of [1, 2, 3, 4]) {
    const b = el('button', { textContent: 'P' + p, title: tr('task.setPriority', { name: prioName(p) }), className: t.priority === p ? 'on' : '' });
    b.dataset.action = 'priority' + p;
    b.setAttribute('aria-pressed', String(t.priority === p));
    b.onclick = () => save({ priority: p, priority_manual: 1 });
    tools.append(b);
  }
  const plan = el('button', { textContent: tr('task.plan'), title: tr('task.planTitle') });
  plan.dataset.action = 'plan';
  plan.onclick = async () => {
    plan.disabled = true; plan.textContent = '…';
    openRows.add(t.id);
    try { await api.elaborate(t.id); } catch (e) {   // success redraws the list
      plan.textContent = tr('task.failed');
      notify(errorText(e));
      setTimeout(() => { plan.disabled = false; plan.textContent = tr('task.plan'); }, 2500);
    }
  };
  const details = el('button', { textContent: tr('task.notes'), title: tr('task.notesTitle') });
  details.dataset.action = 'notes';
  details.setAttribute('aria-expanded', String(openRows.has(t.id)));
  details.onclick = () => {
    const open = row.classList.toggle('open');
    if (open) openRows.add(t.id); else openRows.delete(t.id);
    details.setAttribute('aria-expanded', String(open));
  };
  const del = el('button', { textContent: tr('task.delete'), title: tr('task.deleteTitle') });
  del.dataset.action = 'delete';
  del.onclick = () => {
    if (del.classList.contains('danger')) return attempt(() => api.deleteTask(t.id));
    del.classList.add('danger'); del.textContent = tr('task.sure');
    setTimeout(() => { del.classList.remove('danger'); del.textContent = tr('task.delete'); }, 2500);
  };
  tools.append(plan, details, del);

  const notes = el('textarea', { value: t.notes, placeholder: tr('task.notesPlaceholder') });
  notes.onchange = () => save({ notes: notes.value });
  const reason = t.priority_manual ? tr('meta.manual') : t.priority_reason;
  const meta = [reason && tr('meta.priority', { reason }),
    t.raw_text && t.raw_text !== t.title && tr('meta.said', { text: t.raw_text }),
    tr('meta.added', { when: new Date(t.created_at).toLocaleString(LANG) })].filter(Boolean).join('  ·  ');

  row.append(el('div', { className: 'line' }, check, title, due, dueAt, tools),
    el('div', { className: 'more' }, notes, el('p', { className: 'meta', textContent: meta })));
  return row;
}

api.onTasksChanged(() => { if (mode() === 'board') renderBoard(); });
$('groups').addEventListener('focusout', () => setTimeout(() => { if (boardDirty) renderBoard(); }, 0));
$('search').addEventListener('input', renderBoard);
$('export').addEventListener('change', async (e) => {
  const format = e.target.value; e.target.value = '';
  if (!format) return;
  const r = await attempt(() => api.exportTasks(format));
  if (r?.ok) notify(format === 'clipboard' ? tr('export.copied') : tr('export.saved', { file: r.file }), false);
});

// =================== settings ===================
const form = $('settings-form');
async function openSettings() {
  settings = await api.getSettings();
  form.hotkey.value = settings.hotkey;
  form.claudeModel.value = settings.claudeModel;
  form.dbDir.value = settings.dbDir;
  form.autoStart.checked = settings.autoStart;
  form.historyAfter.value = settings.historyAfter;
  showMicLevel(settings.micLevel);
  form.holdMs.value = settings.holdMs;
  showAccentChoice(settings.accent);
  form.overlayColor.value = settings.overlay.color;
  form.overlayOpacity.value = Math.round(settings.overlay.opacity * 100);
  showOverlayPreview();
  form.preset.value = settings.stt.preset;
  form.baseUrl.value = settings.stt.baseUrl;
  form.model.value = settings.stt.model;
  form.localModel.value = settings.stt.localModel;
  form.language.value = settings.language;
  form.apiKey.value = '';
  syncPresetFields();
  form.apiKey.placeholder = tr(settings.stt.keySessionOnly ? 'set.keySession' : settings.stt.hasKey ? 'set.keySaved' : 'set.keyPaste');
  showDbPath(settings);
  $('autostart-msg').hidden = !settings.autoStartFailed;
  $('settings-msg').textContent = '';
  if ($('settings').hidden) settingsReturn = document.activeElement;
  $('settings').hidden = false;
  document.body.classList.add('settings-open');
  $('tabs').querySelector('[aria-selected=true]').focus();
}
let settingsReturn = null;   // what had the focus before Settings opened: it gets it back
// Settings is a dialog: Tab cycles through it and does not wander into the page behind.
$('settings').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return;
  const items = [...$('settings').querySelectorAll('button, input, select, textarea, [tabindex]')]
    .filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length);
  const first = items[0], last = items.at(-1);
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
function closeSettings() {
  $('settings').hidden = true;
  document.body.classList.remove('settings-open');
  applyOverlay(settings.overlay);   // drop an unsaved preview
  applyAccent(settings.accent);
  const back = settingsReturn;
  settingsReturn = null;
  if (back?.isConnected && back.getClientRects().length && !$('settings').contains(back)) back.focus();
  else if (mode() === 'capture') input.focus();
}

// Primary colour: a palette we maintain (each readable on the dark overlay), or any custom
// colour. The setting holds a palette name or a "#rrggbb" value.
const ACCENTS = {
  coral: '#ff7d6e', amber: '#f5b94a', green: '#6fdc8c', teal: '#4fd1c5',
  blue: '#7c9cff', violet: '#b79bff', pink: '#f58ac0', silver: '#cfd6e4',
};
const DEFAULT_ACCENT = 'coral';   // keep in step with DEFAULTS.accent in src/main.js and --accent in style.css
const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const accentColor = (choice) => ACCENTS[choice] || (isHex(choice) ? choice : ACCENTS[DEFAULT_ACCENT]);
let pickedAccent = DEFAULT_ACCENT;
function applyAccent(choice) {
  const color = accentColor(choice);
  const [r, g, b] = rgb(color);
  const root = document.documentElement.style;
  root.setProperty('--accent', color);
  // text placed on the primary colour (buttons, badge) flips to stay readable
  root.setProperty('--on-accent', 0.299 * r + 0.587 * g + 0.114 * b > 140 ? '#0b0d14' : '#ffffff');
}
function showAccentChoice(choice) {
  pickedAccent = ACCENTS[choice] || isHex(choice) ? choice : DEFAULT_ACCENT;
  for (const b of $('accents').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.accent === pickedAccent));
  markChosen($('accents'));
  $('accent-custom').classList.toggle('on', isHex(pickedAccent));
  $('accent-custom').value = accentColor(pickedAccent);
  applyAccent(pickedAccent);   // live preview; Cancel restores the saved colour
}
for (const [name, color] of Object.entries(ACCENTS)) {
  const b = el('button', { type: 'button' });
  b.dataset.accent = name;
  b.dataset.i18nTitle = 'color.' + name;   // labelled by setLanguage()
  b.setAttribute('role', 'radio');
  b.style.background = color;
  b.onclick = () => showAccentChoice(name);
  $('accent-custom').before(b);
}
$('accent-custom').addEventListener('input', (e) => showAccentChoice(e.target.value));
roving($('accents'), (b) => showAccentChoice(b.dataset.accent));

// Backdrop colour and opacity. Changes are previewed live while the settings are open.
function applyOverlay({ color, opacity }) {
  $('backdrop').style.background = `rgba(${rgb(color).join(', ')}, ${opacity})`;
}
const formOverlay = () => ({ color: form.overlayColor.value, opacity: form.overlayOpacity.value / 100 });
function showOverlayPreview() {
  $('opacity-out').textContent = form.overlayOpacity.value + '%';
  applyOverlay(formOverlay());
}
form.overlayColor.addEventListener('input', showOverlayPreview);
form.overlayOpacity.addEventListener('input', showOverlayPreview);
// Microphone sensitivity. The setting is a level (0 = automatic); the slider shows it on a
// logarithmic scale, right = more sensitive = lower level (speech.js).
const { LEVEL_MIN, LEVEL_MAX, sliderToLevel, levelToSlider } = Speech;
let pickedMicLevel = 0;
function showMicLevel(level, message) {
  pickedMicLevel = level ? Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, level)) : 0;
  form.micSensitivity.value = pickedMicLevel ? levelToSlider(pickedMicLevel) : 50;
  form.micSensitivity.classList.toggle('auto', !pickedMicLevel);
  $('mic-msg').textContent = message || tr(pickedMicLevel ? 'mic.manual' : 'mic.auto');
}
form.micSensitivity.addEventListener('input', () => showMicLevel(sliderToLevel(Number(form.micSensitivity.value))));
$('mic-auto').onclick = () => showMicLevel(0);

// Calibration: listen to the room, then to the user speaking, and put the level between the two.
async function listenFor(analyser, ms) {
  const buf = new Float32Array(analyser.fftSize), rms = [];
  const until = performance.now() + ms;
  while (performance.now() < until) {
    await new Promise((r) => setTimeout(r, 20));
    analyser.getFloatTimeDomainData(buf);
    rms.push(Math.sqrt(buf.reduce((sum, v) => sum + v * v, 0) / buf.length));
  }
  rms.sort((x, y) => x - y);
  return rms[Math.floor(rms.length * 0.95)] || 0;   // the same "loud frames" measure the speech check uses
}
$('mic-calibrate').onclick = async () => {
  const button = $('mic-calibrate');
  button.disabled = true;
  let stream, ctx;
  try {
    stream = await openMic();
    ctx = new AudioContext();
    const analyser = ctx.createAnalyser(); analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    $('mic-msg').textContent = tr('mic.quiet');
    await listenFor(analyser, 400);                 // let the microphone settle
    const noise = await listenFor(analyser, 1800);
    $('mic-msg').textContent = tr('mic.speak');
    const voice = await listenFor(analyser, 4000);
    const level = Speech.calibratedLevel(noise, voice);
    if (level) showMicLevel(level, tr('mic.done')); else showMicLevel(pickedMicLevel, tr('mic.failed'));
  } catch (e) {
    $('mic-msg').textContent = tr('mic.unavailable', { error: e.message });
  }
  stream?.getTracks().forEach((t) => t.stop());
  ctx?.close();
  button.disabled = false;
};

function syncPresetFields() {
  const local = form.preset.value === 'local';   // running locally: pick a model; no server, model name or key
  $('local-model-row').hidden = !local;
  for (const name of ['baseUrl', 'model', 'apiKey']) form[name].closest('label').hidden = local;
}
form.preset.addEventListener('change', () => {
  const p = settings.presets[form.preset.value];
  if (p) { form.baseUrl.value = p.baseUrl; form.model.value = p.model; }
  syncPresetFields();
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await api.saveSettings({
    language: form.language.value,
    hotkey: form.hotkey.value,
    claudeModel: form.claudeModel.value,
    autoStart: form.autoStart.checked,
    historyAfter: form.historyAfter.value,
    accent: pickedAccent,
    overlay: formOverlay(),
    micLevel: pickedMicLevel,
    holdMs: Number(form.holdMs.value),
    stt: {
      preset: form.preset.value, localModel: form.localModel.value,
      baseUrl: form.baseUrl.value, model: form.model.value, apiKey: form.apiKey.value,
    },
  });
  if (r.urlError) { $('settings-msg').textContent = tr(r.urlError === 'URL_INSECURE' ? 'set.urlInsecure' : 'set.urlInvalid'); showTab('voice'); return; }
  // Everything but a refused shortcut is saved by now: the page must work with what was saved,
  // even when the panel stays open (or is cancelled) to pick another shortcut.
  settings = r;
  setLanguage(r.language);   // the interface, and the language speech is transcribed in
  showDbPath(r);
  $('autostart-msg').hidden = !r.autoStartFailed;
  if (!r.hotkeyOk) { $('settings-msg').textContent = tr('set.hotkeyTaken', { hotkey: r.hotkey }); form.hotkey.value = r.hotkey; showTab('general'); return; }
  showHint(r.hotkey);
  closeSettings();
  if (mode() === 'board') renderBoard();
});
// Where the tasks are stored right now; says so when the configured folder could not be reached.
function showDbPath({ dbPath, dbFallback }) {
  $('db-path').textContent = tr(dbFallback ? 'set.dbFallback' : 'set.dbPath', { path: dbPath });
  $('db-path').classList.toggle('warn', !!dbFallback);
}
// The database folder is chosen with a native folder dialog and confirmed before anything moves.
async function chooseDbDir(reset) {
  const r = await api.chooseDbDir({ reset });
  settings = { ...settings, dbDir: r.dbDir, dbPath: r.dbPath, dbFallback: r.dbFallback };
  form.dbDir.value = r.dbDir;
  showDbPath(r);
  $('settings-msg').textContent = r.dbError ? tr('set.dbError', { error: r.dbError }) : r.changed ? tr('set.dbUpdated') : '';
}
form.dbDir.addEventListener('click', () => chooseDbDir(false));
form.dbDir.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseDbDir(false); } });
$('db-default').onclick = () => chooseDbDir(true);
// Settings tabs: one group of fields at a time; the choice is remembered while the app runs.
function showTab(name) {
  for (const b of $('tabs').children) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of form.querySelectorAll('section[data-tab]')) s.hidden = s.dataset.tab !== name;
  markChosen($('tabs'));
}
for (const b of $('tabs').children) {
  const panel = form.querySelector(`section[data-tab="${b.dataset.tab}"]`);
  b.id = 'tab-' + b.dataset.tab;
  panel.id = 'panel-' + b.dataset.tab;
  b.setAttribute('aria-controls', panel.id);
  panel.setAttribute('aria-labelledby', b.id);
  b.onclick = () => showTab(b.dataset.tab);
}
roving($('tabs'), (b) => showTab(b.dataset.tab));
showTab('general');
$('settings-cancel').onclick = closeSettings;
$('btn-settings').onclick = openSettings;

// =================== global keys and chrome ===================
$('btn-mode').onclick = () => setMode(mode() === 'capture' ? 'board' : 'capture');
$('backdrop').onclick = () => api.hide();
['capture', 'board'].forEach((id) => $(id).addEventListener('mousedown', (e) => { if (e.target === e.currentTarget) api.hide(); }));

window.addEventListener('keydown', (e) => {
  if (domHold) domHold.last = Date.now();
  if (e.key === 'Escape') {
    if (!$('settings').hidden) closeSettings();
    else if (document.activeElement?.closest('.task')) document.activeElement.blur();
    else api.hide();
  } else if (e.ctrlKey && e.key === 'Tab') { e.preventDefault(); $('btn-mode').click(); }
  else if (e.ctrlKey && e.key === ',') { e.preventDefault(); openSettings(); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'h') { e.preventDefault(); toggleHistory(); }
  else if (e.key === '/' && mode() === 'board' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('search').focus(); }
});

function showHint(hotkey) {
  $('hint').textContent = tr('hint', { hotkey });
}
api.getSettings().then((s) => { settings = s; setLanguage(s.language); showHint(s.hotkey); applyOverlay(s.overlay); applyAccent(s.accent); });
