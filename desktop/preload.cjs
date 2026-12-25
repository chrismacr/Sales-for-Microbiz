const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('microbizDesktop', {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke('desktop:pick-folder'),
  scanFolder: (folderPath) => ipcRenderer.invoke('desktop:scan-folder', folderPath),
  readDbfFiles: (folderPath) => ipcRenderer.invoke('desktop:read-dbf-files', folderPath),
});
