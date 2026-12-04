// Environment variables the tests use to put stand-ins in place (a fake Claude CLI, a local update
// feed, a pretend graphics card, ...). A packaged app ignores them: a variable set by something else
// on the computer must never swap the program Ögonblick runs or where its updates come from.
// OGONBLICK_NO_AUTOSTART is not here: it only switches something off.
// Outside Electron require('electron') is only the path to its program: not packaged.
const packaged = () => { try { return !!require('electron').app?.isPackaged; } catch { return false; } };

const NAMES = ['OGONBLICK_CLAUDE_BIN', 'OGONBLICK_UPDATE_CONFIG', 'OGONBLICK_MODEL_CACHE', 'OGONBLICK_VULKAN_DEVICES',
  'OGONBLICK_SYSTEM_ROOT', 'OGONBLICK_MODELS_OFFLINE', 'OGONBLICK_TRIGGER'];

const hook = (name) => (packaged() ? undefined : process.env[name]);
// The environment for a child process: without the hooks when packaged.
const childEnv = () => (packaged()
  ? Object.fromEntries(Object.entries(process.env).filter(([k]) => !NAMES.includes(k)))
  : { ...process.env });

module.exports = { NAMES, hook, childEnv };
