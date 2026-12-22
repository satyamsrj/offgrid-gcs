const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('splashAPI', {
  onStatus: (cb) => {
    const listener = (_event, data) => cb(data);
    ipcRenderer.on('boot-status', listener);
    return () => ipcRenderer.removeListener('boot-status', listener);
  },
  skip: () => ipcRenderer.send('splash-skip'),
});
