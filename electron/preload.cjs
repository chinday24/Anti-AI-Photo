const { contextBridge, ipcRenderer } = require('electron');

const desktopApi = {
  isElectron: true,
  platform: process.platform,
  setExportActive: (active) => ipcRenderer.send('desktop:set-export-active', Boolean(active)),
  zoomIn: () => ipcRenderer.invoke('desktop:zoom-step', 0.1),
  zoomOut: () => ipcRenderer.invoke('desktop:zoom-step', -0.1),
  resetZoom: () => ipcRenderer.invoke('desktop:zoom-reset'),
  toggleMaximize: () => ipcRenderer.invoke('desktop:toggle-maximize'),
  toggleFullscreen: () => ipcRenderer.invoke('desktop:toggle-fullscreen'),
};

contextBridge.exposeInMainWorld('antiAiDesktop', desktopApi);
contextBridge.exposeInMainWorld('anbanDesktop', desktopApi);
