const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('traceback', {
  getState: () => ipcRenderer.invoke('state:get'),
  toggleMonitor: () => ipcRenderer.invoke('monitor:toggle'),
  saveSettings: settings => ipcRenderer.invoke('settings:save', settings),
  restoreVersion: (id, overwrite) => ipcRenderer.invoke('version:restore', id, overwrite),
  openPath: path => ipcRenderer.invoke('folder:open', path),
  chooseFolder: () => ipcRenderer.invoke('dialog:choose-folder'),
  openDataFolder: () => ipcRenderer.invoke('settings:open-data'),
  onState: callback => ipcRenderer.on('state:update', (_event, state) => callback(state))
});
