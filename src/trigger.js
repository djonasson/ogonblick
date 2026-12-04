// Linux: lets a keyboard shortcut bound in the desktop settings reach the running app.
// Under Wayland an app cannot register a global shortcut itself, so the desktop runs a command
// instead (see README). Starting the whole app again for that works, but the desktop repeats the
// command about thirty times a second while the keys are held; writing a byte into this named
// pipe costs next to nothing. The pipe lives in the user's runtime folder, which only they can use.
const { execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const formerName = require('./former-name');

// rmSync follows a link and, once the pipe is gone, finds nothing to remove: a link is unlinked.
const unlink = (file) => { try { fs.unlinkSync(file); } catch {} };

// Calls onTrigger() for every write to the pipe. Returns { file, close }, or null where unavailable.
function listen(onTrigger) {
  const dir = process.env.XDG_RUNTIME_DIR;
  // The tests move the pipe; a packaged app never does (it removes whatever is at that path first).
  const file = require('./test-hooks').hook('OGONBLICK_TRIGGER') || (dir && path.join(dir, 'ogonblick-hotkey'));
  if (process.platform !== 'linux' || !file) return null;
  // Shortcuts set up while the app was called Öjnablick write to the pipe of that name: it leads here.
  const former = path.join(path.dirname(file), `${formerName.NAME}-hotkey`);
  try {
    fs.rmSync(file, { force: true });   // left behind by a crash, or not a pipe at all
    unlink(former);
    execFileSync('mkfifo', ['-m', '600', file]);
    try { fs.symlinkSync(path.basename(file), former); } catch {}
    // Opened for reading and writing so it never reports "end of file" when a writer closes it.
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    const pipe = new net.Socket({ fd, readable: true, writable: false });
    pipe.on('data', () => onTrigger());
    pipe.on('error', () => {});
    return { file, close() { pipe.destroy(); fs.rmSync(file, { force: true }); unlink(former); } };
  } catch (e) {
    console.warn('Shortcut pipe unavailable:', e.message);
    return null;
  }
}

module.exports = { listen };
