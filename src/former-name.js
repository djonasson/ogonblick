// Until version 0.1.4 the app was called Öjnablick. What it left on the computer under that name is
// carried over, so an update keeps the user's settings, tasks, downloaded models, start at login and
// keyboard shortcut. (The Windows appId keeps the old name on purpose: changing it would install
// the new version next to the old one instead of updating it.)
const fs = require('fs');
const os = require('os');
const path = require('path');

const NAME = 'ojnablick';

// Chromium marks a profile folder in use with SingletonLock, a link to "<host>-<pid>".
function inUse(dir) {
  try {
    const target = fs.readlinkSync(path.join(dir, 'SingletonLock'));
    const at = target.lastIndexOf('-');
    if (target.slice(0, at) !== os.hostname()) return false;
    process.kill(Number(target.slice(at + 1)), 0);
    return true;
  } catch (e) { return e.code === 'EPERM'; }   // EPERM: the process exists but is someone else's
}

// Electron keeps settings, the default database and the speech models in a folder named after the
// app. Returns the folder to use: on the first start under the new name, the old folder is moved to
// the new name. Electron has made the new folder by then (empty, or with only its own caches), so it
// is replaced only while it holds none of the app's data. When the old folder cannot be moved (the
// old version still runs, or a file in it is open), it is used where it is: never an empty start.
const DATA = ['settings.json', 'tasks.db', 'models'];
function dataFolder(dataDir) {
  const from = path.join(path.dirname(dataDir), NAME);
  if (from === dataDir || !fs.existsSync(from) || DATA.some((f) => fs.existsSync(path.join(dataDir, f)))) return dataDir;
  if (inUse(from)) return from;
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.renameSync(from, dataDir);
    return dataDir;
  } catch (e) {
    console.warn('Could not move the data of Öjnablick, using it where it is:', e.message);
    return fs.existsSync(from) ? from : dataDir;
  }
}

module.exports = { NAME, dataFolder, inUse };
