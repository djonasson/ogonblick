// The graphics card check before the accurate speech model loads (src/gpu.js).
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const gpu = require('../../src/gpu');

const SOFTWARE = [{ name: 'llvmpipe (LLVM 22.1.2, 256 bits)', type: 4 }];
const NVIDIA = [{ name: 'NVIDIA GeForce RTX 4070', type: 2 }, ...SOFTWARE];
let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'ojnablick-gpu-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));
const put = (file, text = '') => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
const kernelModule = (version, open = false) => put('proc/driver/nvidia/version',
  `NVRM version: NVIDIA UNIX ${open ? 'Open Kernel Module for x86_64' : 'x86_64 Kernel Module'}  ${version}  Tue Jul  7 12:38:21 UTC 2026\nGCC version:  gcc version 15.2.0\n`);
const libraries = (version) => { for (const lib of ['libnvidia-glcore.so', 'libcuda.so']) put(`usr/lib/x86_64-linux-gnu/${lib}.${version}`); };

test('a real graphics card next to the software one is used', () => {
  assert.deepEqual(gpu.check({ platform: 'linux', devices: NVIDIA, root }), { usable: true, reboot: false, devices: NVIDIA });
});

test('only the software device: the graphics card is not used', () => {
  assert.deepEqual(gpu.check({ platform: 'linux', devices: SOFTWARE, root }), { usable: false, reboot: false, devices: SOFTWARE });
  assert.equal(gpu.check({ platform: 'linux', devices: [], root }).usable, false, 'nor when Vulkan finds no device at all');
});

test('without Vulkan, or outside Linux, loading the model is left to find out', () => {
  assert.equal(gpu.check({ platform: 'linux', devices: null, root }).usable, true);
  assert.equal(gpu.check({ platform: 'win32', devices: SOFTWARE, root }).usable, true);
});

test('NVIDIA driver updated while running: restarting the computer helps', () => {
  kernelModule('580.178.04');
  libraries('580.196.07');
  assert.equal(gpu.nvidiaMismatch(root), true);
  assert.deepEqual(gpu.check({ platform: 'linux', devices: SOFTWARE, root }), { usable: false, reboot: true, devices: SOFTWARE });
  kernelModule('580.178.04', true);
  assert.equal(gpu.nvidiaMismatch(root), true, 'the open kernel module words its version line differently');
});

test('NVIDIA kernel module and libraries of the same version: no restart hint', () => {
  kernelModule('580.196.07');
  libraries('580.196.07');
  assert.equal(gpu.nvidiaMismatch(root), false);
  assert.equal(gpu.check({ platform: 'linux', devices: SOFTWARE, root }).reboot, false);
});

test('no NVIDIA driver, or no libraries found: no restart hint from it', () => {
  assert.equal(gpu.nvidiaMismatch(root), false);
  kernelModule('580.178.04');
  assert.equal(gpu.nvidiaMismatch(root), false);
});

test('the system says a restart is waiting: it is suggested', () => {
  put('var/run/reboot-required', '*** System restart required ***\n');
  assert.equal(gpu.check({ platform: 'linux', devices: SOFTWARE, root }).reboot, true);
  assert.equal(gpu.check({ platform: 'linux', devices: NVIDIA, root }).reboot, false, 'not while the graphics card works');
});

test('asks the real Vulkan of this computer without failing', { skip: process.platform !== 'linux' }, () => {
  const devices = gpu.vulkanDevices();
  assert.ok(devices === null || devices.every((d) => Number.isInteger(d.type) && typeof d.name === 'string'), JSON.stringify(devices));
});
