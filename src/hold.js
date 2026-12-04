// Detects when the keys of the global shortcut are released.
// Electron only reports the key press, so on Windows the physical key state is
// polled through user32 while the shortcut is held. On other platforms this
// returns null and the overlay falls back to keyup events in the focused window.
const VK = { CTRL: 0x11, CONTROL: 0x11, COMMANDORCONTROL: 0x11, CMDORCTRL: 0x11, ALT: 0x12, OPTION: 0x12,
  SHIFT: 0x10, SUPER: 0x5b, META: 0x5b, SPACE: 0x20, TAB: 0x09, ENTER: 0x0d, RETURN: 0x0d, ESCAPE: 0x1b };

function toVks(accelerator) {
  return accelerator.split('+').map((part) => {
    const k = part.trim().toUpperCase();
    if (VK[k]) return VK[k];
    if (/^[A-Z0-9]$/.test(k)) return k.charCodeAt(0);
    const f = /^F(\d{1,2})$/.exec(k);
    if (f) return 0x6f + Number(f[1]);
    return null;
  }).filter(Boolean);
}

// keyDown(vk): whether that key is down right now; null where that cannot be known.
let keyDown = null;
if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    const getAsyncKeyState = koffi.load('user32.dll').func('short __stdcall GetAsyncKeyState(int vKey)');
    keyDown = (vk) => (getAsyncKeyState(vk) & 0x8000) !== 0;
  } catch (e) { console.warn('Native key polling unavailable:', e.message); }
}
// The tests put a pretend keyboard here, to drive this path on any platform (null: none).
function setKeyState(fn) { keyDown = fn; }

// Calls onRelease() once any key of the accelerator goes up. Returns a cancel
// function, or null when native detection is not available on this platform.
function watchRelease(accelerator, onRelease) {
  if (!keyDown) return null;
  const vks = toVks(accelerator);
  if (!vks.length) return null;
  const timer = setInterval(() => {
    if (vks.every((vk) => keyDown(vk))) return;
    clearInterval(timer);
    onRelease();
  }, 15);
  return () => clearInterval(timer);
}

// Linux, shortcut bound in the desktop settings (see trigger.js): the desktop triggers the app
// again and again while the keys are held (key auto-repeat) and stops when they are released, so
// the repeats themselves tell whether the keys are still down. ping() is called for every trigger
// after the first. onHeld() fires once the keys have been held for holdMs, onRelease() when the
// repeats stop, or when none ever came (a short press).
const FIRST_REPEAT_MS = 1200;   // longer than any usual delay before auto-repeat starts (the overlay's watch uses it too)
const REPEAT_MS = 150;          // two triggers this close together are auto-repeat, not two presses
const RELEASE_MS = 300;         // no repeat for this long: the keys are up
function watchRepeats({ holdMs, onHeld, onRelease }) {
  const start = Date.now();
  let last = start, held = false;
  let timer = setTimeout(onRelease, FIRST_REPEAT_MS);
  return {
    ping() {
      const now = Date.now(), repeating = now - last < REPEAT_MS;
      last = now;
      if (!repeating) return;
      if (!held && now - start >= holdMs) { held = true; onHeld(); }
      clearTimeout(timer);
      timer = setTimeout(onRelease, RELEASE_MS);
    },
    cancel() { clearTimeout(timer); },
  };
}

module.exports = { watchRelease, watchRepeats, toVks, setKeyState, FIRST_REPEAT_MS };
