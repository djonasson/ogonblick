const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
const on = (channel) => (fn) => ipcRenderer.on(channel, (_e, data) => fn(data));

contextBridge.exposeInMainWorld('ogonblick', {
  listTasks: call('tasks:list'),
  addTask: call('tasks:add'),
  updateTask: call('tasks:update'),
  deleteTask: call('tasks:delete'),
  exportTasks: call('tasks:export'),
  refine: call('ai:refine'),
  elaborate: call('ai:elaborate'),
  transcribe: call('stt:transcribe'),
  getSettings: call('settings:get'),
  saveSettings: call('settings:save'),
  chooseDbDir: call('settings:chooseDbDir'),
  hide: call('overlay:hide'),
  onOpen: on('overlay:open'),
  onHidden: on('overlay:hidden'),
  onHoldRecord: on('hold:record'),
  onHoldEnd: on('hold:end'),
  onHoldPing: on('hold:ping'),
  holdDone: () => ipcRenderer.send('hold:done'),
  onTasksChanged: on('tasks:changed'),
  onSttProgress: on('stt:progress'),
  onSttFallback: on('stt:fallback'),
});
