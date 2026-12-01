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

// The real path of `file` (symbolic links resolved) when no other local user could put something
// else there before the next login, otherwise null. Not trusted: a shared temporary folder, or the
// file or one of its parent folders belonging to someone other than this user or root, writable by
// everyone, or writable by a group other than this user's own (root's choice of group is accepted).
// The entry names the resolved path, so what was checked is what runs.
function trustedPath(file) {
  try {
    const real = fs.realpathSync(file);
    const shared = [os.tmpdir(), '/tmp', '/var/tmp', '/dev/shm'].map((d) => { try { return fs.realpathSync(d); } catch { return d; } });
    if (shared.some((d) => real === d || real.startsWith(d + path.sep))) return null;
    const me = process.getuid(), myGroup = process.getgid();
    for (let p = real; ; p = path.dirname(p)) {
      const st = fs.statSync(p);
      if (st.uid !== 0 && st.uid !== me) return null;
      if (st.mode & 0o002) return null;
      if ((st.mode & 0o020) && st.uid !== 0 && st.gid !== myGroup) return null;
      if (path.dirname(p) === p) return real;
    }
  } catch { return null; }   // cannot be checked: do not trust it
}

function set(enabled) {
  if (process.env.OJNABLICK_NO_AUTOSTART) return; // used by the test scripts
  if (process.platform === 'linux') {
    const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'ojnablick.desktop');
    // Inside an AppImage the running binary sits in a temporary mount under /tmp. That path is gone
    // after exit, and another local user could recreate it, so the entry must name the AppImage
    // file itself; a path another user could replace is never written.
    const exe = process.env.APPIMAGE || process.execPath;
    const command = enabled ? [exe, ...launchArgs()].map(trustedPath) : [];
    if (!enabled || command.includes(null)) return fs.rmSync(file, { force: true });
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
