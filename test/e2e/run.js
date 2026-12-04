// End-to-end test: `npm run test:e2e`.
// Starts the real app twice against one throwaway profile (the second start checks what must
// survive a restart) and fails if any check fails. Nothing real is touched: no login item, no
// user database, no Claude account, no speech service, no release feed, no microphone, not even
// the clipboard.
// On Linux it runs without a window; elsewhere the overlay appears on screen while it runs.
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');   // from Node this is the path of the Electron binary

// Linux: no window is put on screen, so the test neither gets in the way nor picks up what the
// person at the keyboard is typing (their key presses would end a simulated hold of the shortcut).
// Electron cannot always start that way (not while the screen is locked, for one): if it crashes,
// the test runs again with the overlay shown. E2E_SHOW=1 shows it from the start.
const windowless = process.platform === 'linux' && !process.env.E2E_SHOW;
let profile;

// Runs both starts of the app. Returns 'passed', 'failed', or 'crashed' when Electron itself died.
function run(flags) {
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ogonblick-e2e-'));
  const env = {
    ...process.env,
    E2E_PROFILE: profile,
    // Linux: the Electron binary in node_modules has no sandbox helper set up and, on Ubuntu, no
    // permission to do without one. The tests only load the app's own pages.
    ...(process.platform === 'linux' ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
  };
  try {
    for (const phase of ['1', '2']) {
      if (phase === '2') prepareRestart();
      const r = spawnSync(electron, [...flags, path.join(__dirname, 'app.js')], { env: { ...env, E2E_PHASE: phase }, stdio: 'inherit', timeout: 240000 });
      if (r.status === 0) continue;
      console.log(`end-to-end phase ${phase}: ${r.error ? r.error.message : r.signal ? 'ended by ' + r.signal : 'exit code ' + r.status}`);
      return r.signal && !r.error ? 'crashed' : 'failed';
    }
    // Linux: the first start after the rename, with the data the app left under its former name in
    // the usual data folder (here a folder of the test's own, through XDG_CONFIG_HOME).
    if (process.platform === 'linux') {
      const config = path.join(profile, 'xdg'), former = path.join(config, 'ojnablick');
      fs.mkdirSync(path.join(former, 'models'), { recursive: true });
      fs.writeFileSync(path.join(former, 'settings.json'), JSON.stringify({ accent: '#123456', language: 'en', autoStart: false, dbDir: path.join(profile, 'gone') }));
      fs.writeFileSync(path.join(former, 'models', 'kept'), '');
      const r = spawnSync(electron, [...flags, path.join(__dirname, 'app.js')], { env: { ...env, E2E_PHASE: 'former', XDG_CONFIG_HOME: config }, stdio: 'inherit', timeout: 120000 });
      if (r.status !== 0) { console.log(`end-to-end phase former: ${r.error ? r.error.message : r.signal ? 'ended by ' + r.signal : 'exit code ' + r.status}`); return r.signal && !r.error ? 'crashed' : 'failed'; }
    }
    // An update installed on quit starts the new version once with this set: it must exit at once.
    const r = spawnSync(electron, [...flags, path.join(__dirname, 'app.js')], { env: { ...env, E2E_PHASE: 'exit', APPIMAGE_EXIT_AFTER_INSTALL: 'true' }, stdio: 'inherit', timeout: 60000 });
    if (r.status !== 0) { console.log('end-to-end: the app did not exit when started to finish an update'); return 'failed'; }
    return 'passed';
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
}

let result = run(windowless ? ['--ozone-platform=headless'] : []);
if (result === 'crashed' && windowless) {
  console.log('end-to-end: Electron could not run without a window here; running again on screen');
  result = run([]);
}
process.exit(result === 'passed' ? 0 : 1);

// Between the two starts: what an older version or an absent synced folder would leave behind.
function prepareRestart() {
  const file = path.join(profile, 'data', 'settings.json');
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  settings.stt.keyEnc = 'plain:legacy-key';                    // stored unencrypted by an older version
  fs.writeFileSync(path.join(profile, 'blocked'), '');         // a file where the database folder should be
  settings.dbDir = path.join(profile, 'blocked', 'db');
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
}
