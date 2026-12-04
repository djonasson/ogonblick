// Automatic updates from the project's GitHub releases (electron-updater).
// A newer release is downloaded in the background and installed when the app quits; the tray menu
// offers to restart at once. Only the installed forms can replace themselves: the Windows install
// and the Linux AppImage. Run from source or from an unpacked folder, nothing is checked.
const { app } = require('electron');

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
let updater = null;
let readyVersion = null;

// onReady(version) is called once an update is downloaded and waiting.
function start(onReady) {
  // OGONBLICK_UPDATE_CONFIG: the tests put a file here that names a stand-in for the release feed.
  const config = require('./test-hooks').hook('OGONBLICK_UPDATE_CONFIG');
  const installed = app.isPackaged && (process.platform === 'win32' || !!process.env.APPIMAGE);
  if (!config && !installed) return;
  updater = require('electron-updater').autoUpdater;
  if (config) { updater.updateConfigPath = config; updater.forceDevUpdateConfig = true; }
  updater.on('update-downloaded', (info) => { readyVersion = info.version; onReady(info.version); });
  updater.on('error', () => {});   // offline or no release yet: try again at the next check
  const check = () => updater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, CHECK_EVERY_MS).unref();
}

// Quit, install the downloaded update and start the new version.
function restart() {
  if (!readyVersion) return;
  app.isQuitting = true;   // the window otherwise refuses to close
  updater.quitAndInstall(true, true);
}

module.exports = { start, restart, ready: () => readyVersion };
