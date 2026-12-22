const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('chatDesktop', {
  isDesktop: true,
  notify: (payload) => ipcRenderer.send('chat:notify', payload),
  setBadge: (count) => ipcRenderer.send('chat:badge', Number(count) || 0),
  getServerUrl: () => ipcRenderer.invoke('chat:get-server-url'),
  setServerUrl: (url) => ipcRenderer.invoke('chat:set-server-url', String(url || '')),
});
