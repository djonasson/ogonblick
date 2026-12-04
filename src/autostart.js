// Start Ögonblick when the user logs in.
// Windows and macOS: the OS login-items API. Linux: an XDG autostart entry.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const formerName = require('./former-name');

// When run from source the executable is Electron itself, so it needs the app folder as argument.
const launchArgs = () => (app.isPackaged ? [] : [app.getAppPath()]);

// Desktop Entry quoting: wrap in double quotes and escape the characters that are special inside them.
const quote = (s) => '"' + s.replace(/(["`$\\])/g, '\\$1') + '"';

// The real path of `file` (symbolic links resolved) when no other local user could put something
// else there before the next login, otherwise null. Not trusted: a shared temporary folder, or the
// file or one of its parent folders belonging to someone other than this user or root, writable by
// everyone, or writable by a group (other than root's own, or this user's verified private group).
// The entry names the resolved path, so what was checked is what runs.
// Whether this user's primary group is theirs alone: it carries the user's name, lists no other
// member, and is no other account's primary group. Accounts from a directory service are not in
// these files, so the group then counts as shared.
function privateGroup() {
  try {
    const uid = process.getuid(), gid = process.getgid();
    const rows = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => l.split(':'));
    const accounts = rows('/etc/passwd');
    const me = accounts.find((a) => Number(a[2]) === uid);
    const group = rows('/etc/group').find((g) => Number(g[2]) === gid);
    if (!me || !group || group[0] !== me[0]) return false;
    if ((group[3] || '').split(',').some((m) => m && m !== me[0])) return false;
    return !accounts.some((a) => Number(a[3]) === gid && a !== me);
  } catch { return false; }
}

function trustedPath(file) {
  try {
    const real = fs.realpathSync(file);
    const shared = [os.tmpdir(), '/tmp', '/var/tmp', '/dev/shm'].map((d) => { try { return fs.realpathSync(d); } catch { return d; } });
    if (shared.some((d) => real === d || real.startsWith(d + path.sep))) return null;
    const me = process.getuid(), myGroup = process.getgid(), mine = privateGroup();
    for (let p = real; ; p = path.dirname(p)) {
      const st = fs.statSync(p);
      if (st.uid !== 0 && st.uid !== me) return null;
      if (st.mode & 0o002) return null;
      if ((st.mode & 0o020) && !(st.uid === 0 && st.gid === 0) && !(mine && st.gid === myGroup)) return null;
      if (path.dirname(p) === p) return real;
    }
  } catch { return null; }   // cannot be checked: do not trust it
}

function set(enabled) {
  if (process.env.OGONBLICK_NO_AUTOSTART) return; // used by the test scripts
  if (process.platform === 'linux') {
    const folder = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart');
    const file = path.join(folder, 'ogonblick.desktop');
    fs.rmSync(path.join(folder, `${formerName.NAME}.desktop`), { force: true });   // written under the app's former name
    // Inside an AppImage the running binary sits in a temporary mount under /tmp. That path is gone
    // after exit, and another local user could recreate it, so the entry must name the AppImage
    // file itself; a path another user could replace is never written.
    const exe = process.env.APPIMAGE || process.execPath;
    const command = enabled ? [exe, ...launchArgs()].map(trustedPath) : [];
    if (!enabled || command.includes(null)) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      '[Desktop Entry]', 'Type=Application', 'Name=Ögonblick',
      `Exec=${command.map(quote).join(' ')}`,
      'X-GNOME-Autostart-enabled=true', '',
    ].join('\n'));
    return;
  }
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: launchArgs() });
}

module.exports = { set };
