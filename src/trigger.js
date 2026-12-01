// Linux: lets a keyboard shortcut bound in the desktop settings reach the running app.
// Under Wayland an app cannot register a global shortcut itself, so the desktop runs a command
// instead (see README). Starting the whole app again for that works, but the desktop repeats the
// command about thirty times a second while the keys are held; writing a byte into this named
// pipe costs next to nothing. The pipe lives in the user's runtime folder, which only they can use.
const { execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

// Calls onTrigger() for every write to the pipe. Returns { file, close }, or null where unavailable.
function listen(onTrigger) {
  const dir = process.env.XDG_RUNTIME_DIR;
  const file = process.env.OJNABLICK_TRIGGER || (dir && path.join(dir, 'ojnablick-hotkey'));
  if (process.platform !== 'linux' || !file) return null;
  try {
    fs.rmSync(file, { force: true });   // left behind by a crash, or not a pipe at all
    execFileSync('mkfifo', ['-m', '600', file]);
    // Opened for reading and writing so it never reports "end of file" when a writer closes it.
    const fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
    const pipe = new net.Socket({ fd, readable: true, writable: false });
    pipe.on('data', () => onTrigger());
    pipe.on('error', () => {});
    return { file, close() { pipe.destroy(); fs.rmSync(file, { force: true }); } };
  } catch (e) {
    console.warn('Shortcut pipe unavailable:', e.message);
    return null;
  }
}

module.exports = { listen };
