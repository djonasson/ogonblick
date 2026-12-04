#!/usr/bin/env node
// Stand-in for the Claude Code CLI in the tests: speaks the same stream-json protocol and gives
// predictable answers worked out from the input, so no account, network or waiting is needed.
//   FAKE_CLAUDE_LOG   file that receives one JSON line per start (arguments) and per request (prompt)
// Words in the input steer the answer: "urgent"/"blocked" = priority 1, "someday" = 4, "tomorrow"
// gives a deadline (with "noon": 12:00), "CLAUDE-ERROR" an error result, "CLAUDE-GARBAGE" a
// reply that is not JSON, "CLAUDE-ODD" out-of-range values, "CLAUDE-HANG" no answer at all,
// "CLAUDE-EXIT" an exit with a message on stderr and no answer, "CLAUDE-SLOW" the answer a second late.
const fs = require('fs');

const log = (entry) => { if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(entry) + '\n'); };
log({ args: process.argv.slice(2) });

const tomorrow = () => {
  const d = new Date(Date.now() + 86400e3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function answer(prompt) {
  const input = (/<input>\n([\s\S]*)\n<\/input>/.exec(prompt) || [])[1] || '';
  if (prompt.startsWith('MODE: ELABORATE')) return { notes: '- First step\n- Second step\n- Third step' };
  if (input.includes('CLAUDE-ODD')) return { title: '', priority: 9, reason: 'x'.repeat(500), due: 'next week' };
  const title = input.replace(/\b(uh|um|like)\b\s*/gi, '').replace(/\s+/g, ' ').trim();
  return {
    title: title.charAt(0).toUpperCase() + title.slice(1),
    priority: /urgent|blocked/i.test(input) ? 1 : /someday/i.test(input) ? 4 : 3,
    reason: 'Decided by the test double',
    due: /tomorrow/i.test(input) ? tomorrow() + (/noon/i.test(input) ? 'T12:00' : '') : null,
  };
}

function reply(prompt) {
  process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init' }) + '\n');
  if (prompt.includes('CLAUDE-ERROR')) process.stdout.write(JSON.stringify({ type: 'result', is_error: true, result: 'Simulated failure' }) + '\n');
  else if (prompt.includes('CLAUDE-GARBAGE')) process.stdout.write(JSON.stringify({ type: 'result', result: 'I cannot answer that.' }) + '\n');
  else process.stdout.write(JSON.stringify({ type: 'result', result: 'Here you go: ' + JSON.stringify(answer(prompt)) }) + '\n');
}

let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let prompt;
    try { prompt = JSON.parse(line).message.content; } catch { continue; }
    log({ prompt });
    if (prompt.includes('CLAUDE-HANG')) continue;
    if (prompt.includes('CLAUDE-SLOW')) { setTimeout(() => reply(prompt), 1000); continue; }
    if (prompt.includes('CLAUDE-EXIT')) { process.stderr.write('Not logged in\n'); process.exit(3); }
    reply(prompt);
  }
});
