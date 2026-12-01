// Start Öjnablick when the user logs in.
// Windows and macOS: the OS login-items API. Linux: an XDG autostart entry.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// When run from source the executable is Electron itself, so it needs the app folder as argument.
const launchArgs = () => (app.isPackaged ? [] : [app.getAppPath()]);

// Desktop Entry quoting: wrap in double quotes and escape the characters that are special inside them.
const quote = (s) => '"' + s.replace(/(["`$\\])/g, '\\$1') + '"';

// Whether another local user could put something else at `file` before the next login: it lies in
// a shared temporary folder, or the file or one of its parent folders is writable by everyone.
// Symbolic links are resolved first, so the check is made on what would really run.
function replaceable(file) {
  try {
    let p = fs.realpathSync(file);
    const shared = [os.tmpdir(), '/tmp', '/var/tmp', '/dev/shm'].map((d) => { try { return fs.realpathSync(d); } catch { return d; } });
    if (shared.some((d) => p === d || p.startsWith(d + path.sep))) return true;
    for (;;) {
      if (fs.statSync(p).mode & 0o002) return true;
      const parent = path.dirname(p);
      if (parent === p) return false;
      p = parent;
    }
  } catch { return true; }   // cannot be checked: do not trust it
}

function set(enabled) {
  if (process.env.OJNABLICK_NO_AUTOSTART) return; // used by the test scripts
  if (process.platform === 'linux') {
    const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'ojnablick.desktop');
    // Inside an AppImage the running binary sits in a temporary mount under /tmp. That path is gone
    // after exit, and another local user could recreate it, so the entry must name the AppImage
    // file itself; a path another user could replace is never written.
    const exe = process.env.APPIMAGE || process.execPath;
    const command = [exe, ...launchArgs()];
    if (!enabled || command.some(replaceable)) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      '[Desktop Entry]', 'Type=Application', 'Name=Öjnablick',
      `Exec=${command.map(quote).join(' ')}`,
      'X-GNOME-Autostart-enabled=true', '',
    ].join('\n'));
    return;
  }
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: launchArgs() });
}

module.exports = { set };
