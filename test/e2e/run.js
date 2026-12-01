// End-to-end test: `npm run test:e2e`.
// Starts the real app twice against one throwaway profile (the second start checks what must
// survive a restart) and fails if any check fails. Nothing real is touched: no login item, no
// user database, no Claude account, no speech service, no microphone, not even the clipboard.
// On Linux it runs without a window; elsewhere the overlay appears on screen while it runs.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');   // from Node this is the path of the Electron binary

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ojnablick-e2e-'));
const env = {
  ...process.env,
  E2E_PROFILE: profile,
  // Linux: the Electron binary in node_modules has no sandbox helper set up and, on Ubuntu, no
  // permission to do without one. The tests only load the app's own pages.
  ...(process.platform === 'linux' ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
};

// Linux: no window is put on screen, so the test neither gets in the way nor picks up what the
// person at the keyboard is typing (their key presses would end a simulated hold of the shortcut).
// E2E_SHOW=1 shows the overlay while it is tested.
const hidden = process.platform === 'linux' && !process.env.E2E_SHOW ? ['--ozone-platform=headless'] : [];

let failed = false;
for (const phase of ['1', '2']) {
  if (phase === '2') prepareRestart();
  const r = spawnSync(electron, [...hidden, path.join(__dirname, 'app.js')], { env: { ...env, E2E_PHASE: phase }, stdio: 'inherit', timeout: 240000 });
  if (r.status !== 0) { failed = true; console.log(`end-to-end phase ${phase}: ${r.error ? r.error.message : 'exit code ' + r.status}`); break; }
}
fs.rmSync(profile, { recursive: true, force: true });
process.exit(failed ? 1 : 0);

// Between the two starts: what an older version or an absent synced folder would leave behind.
function prepareRestart() {
  const file = path.join(profile, 'data', 'settings.json');
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  settings.stt.keyEnc = 'plain:legacy-key';                    // stored unencrypted by an older version
  fs.writeFileSync(path.join(profile, 'blocked'), '');         // a file where the database folder should be
  settings.dbDir = path.join(profile, 'blocked', 'db');
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}
