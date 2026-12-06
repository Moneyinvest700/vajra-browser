const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => ipcRenderer.on(ch, (_e, ...a) => cb(...a));

contextBridge.exposeInMainWorld('ml', {
  call: (name, ...args) => ipcRenderer.invoke('call', name, ...args),
  onStatus: on('status'),
  onEvent: on('event'),
  onSync: on('sync'),
  onBot: on('bot'),
  onUpdate: on('update'),
  onEngineDownload: on('engine-download'),
  onLicense: on('license')
});
