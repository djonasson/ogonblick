// Can the accurate speech model really use a graphics card? Runs in the speech process just before
// that model loads.
//
// On Linux, WebGPU runs on Vulkan. When the graphics driver cannot start, Vulkan still offers its
// software device (llvmpipe), which does "GPU" work on the processor. The large model then loads
// without any error and keeps every core busy for minutes per dictation, so asking Vulkan first is
// the only way to notice. Each speech process asks again: once the driver works, the graphics card
// is used again with no restart of Öjnablick.
//
// The usual reason on Linux: the graphics driver was updated while the computer kept running.
// Programs that were already running keep the old driver and work. Every program started since
// gets the new one, which refuses to work with the old kernel module that is still loaded, until
// the computer is restarted. The package update does not always say that a restart is needed.
const fs = require('fs');
const path = require('path');

const CPU = 4;   // VkPhysicalDeviceType: 0 other, 1 integrated, 2 discrete, 3 virtual, 4 cpu

// The Vulkan devices this process can use, as [{ name, type }], or null when that cannot be
// found out (no Vulkan on the system). OJNABLICK_VULKAN_DEVICES: the tests put a stand-in list here.
function vulkanDevices() {
  if (process.env.OJNABLICK_VULKAN_DEVICES) return JSON.parse(process.env.OJNABLICK_VULKAN_DEVICES);
  let koffi, lib;
  try { koffi = require('koffi'); lib = koffi.load('libvulkan.so.1'); } catch { return null; }
  const Info = koffi.struct('VkInstanceCreateInfo', {
    sType: 'uint32', pNext: 'void *', flags: 'uint32', pApplicationInfo: 'void *',
    enabledLayerCount: 'uint32', ppEnabledLayerNames: 'void *', enabledExtensionCount: 'uint32', ppEnabledExtensionNames: 'void *',
  });
  const create = lib.func('int vkCreateInstance(const VkInstanceCreateInfo *info, void *alloc, _Out_ void **instance)');
  const enumerate = lib.func('int vkEnumeratePhysicalDevices(void *instance, _Inout_ uint32_t *count, void *devices)');
  const properties = lib.func('void vkGetPhysicalDeviceProperties(void *device, _Out_ uint8_t *properties)');
  const destroy = lib.func('void vkDestroyInstance(void *instance, void *alloc)');
  const instance = [null];
  if (create({ sType: 1 /* VK_STRUCTURE_TYPE_INSTANCE_CREATE_INFO */ }, null, instance) !== 0) return null;
  try {
    const count = [0];
    if (enumerate(instance[0], count, null) !== 0) return null;
    const handles = Buffer.alloc(8 * count[0]);
    if (count[0] && enumerate(instance[0], count, handles) < 0) return null;
    const devices = [];
    for (let i = 0; i < count[0]; i++) {
      const p = Buffer.alloc(1024);   // VkPhysicalDeviceProperties: deviceType at 16, deviceName (256 chars) at 20
      properties(koffi.decode(handles, i * 8, 'void *'), p);
      devices.push({ type: p.readUInt32LE(16), name: p.toString('utf8', 20, Math.max(20, p.indexOf(0, 20))) });
    }
    return devices;
  } finally { destroy(instance[0], null); }
}

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

// True when the loaded NVIDIA kernel module is not the version of the installed NVIDIA libraries.
function nvidiaMismatch(root) {
  const loaded = /Kernel Module\b.*?(\d+\.\d+(?:\.\d+)?)/.exec(read(path.join(root, 'proc/driver/nvidia/version')) || '');
  if (!loaded) return false;
  const installed = new Set();
  for (const dir of ['usr/lib/x86_64-linux-gnu', 'usr/lib/aarch64-linux-gnu', 'usr/lib64', 'usr/lib']) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, dir)); } catch {}
    for (const name of names) {
      const m = /^lib(?:nvidia-glcore|nvidia-eglcore|cuda)\.so\.(\d+\.\d+(?:\.\d+)?)$/.exec(name);
      if (m) installed.add(m[1]);
    }
  }
  return installed.size > 0 && !installed.has(loaded[1]);
}

// { usable, reboot, devices }: usable is false only when Vulkan is there but offers nothing except
// software devices; reboot says a restart of the computer is waiting and will probably fix that.
// root: where the system's files are looked for (the tests use a folder of their own).
function check({ platform = process.platform, devices, root = process.env.OJNABLICK_SYSTEM_ROOT || '/' } = {}) {
  if (platform !== 'linux') return { usable: true, reboot: false, devices: null };   // a missing card makes loading fail there
  if (devices === undefined) { try { devices = vulkanDevices(); } catch { devices = null; } }
  if (!devices || devices.some((d) => d.type !== CPU)) return { usable: true, reboot: false, devices };
  const reboot = nvidiaMismatch(root) || fs.existsSync(path.join(root, 'var/run/reboot-required'));
  return { usable: false, reboot, devices };
}

module.exports = { check, nvidiaMismatch, vulkanDevices };
