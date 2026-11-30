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

function set(enabled) {
  if (process.env.OJNABLICK_NO_AUTOSTART) return; // used by the test scripts
  if (process.platform === 'linux') {
    const file = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'ojnablick.desktop');
    // Inside an AppImage the running binary sits in a temporary mount under /tmp. That path is gone
    // after exit, and another local user could recreate it, so the entry must name the AppImage
    // file itself; a path under the temp folder is never written.
    const exe = process.env.APPIMAGE || process.execPath;
    if (!enabled || exe.startsWith(os.tmpdir() + path.sep)) return fs.rmSync(file, { force: true });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, [
      '[Desktop Entry]', 'Type=Application', 'Name=Öjnablick',
      `Exec=${[exe, ...launchArgs()].map(quote).join(' ')}`,
      'X-GNOME-Autostart-enabled=true', '',
    ].join('\n'));
    return;
  }
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: launchArgs() });
}

module.exports = { set };
