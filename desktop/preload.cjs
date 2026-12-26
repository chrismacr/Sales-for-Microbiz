const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('microbizDesktop', {
  isDesktop: true,
  pickFolder: () => ipcRenderer.invoke('desktop:pick-folder'),
  scanFolder: (folderPath) => ipcRenderer.invoke('desktop:scan-folder', folderPath),
  readDbfFiles: (folderPath) => ipcRenderer.invoke('desktop:read-dbf-files', folderPath),
  getAppInfo: () => ipcRenderer.invoke('desktop:get-app-info'),
  checkGithubUpdate: (repoSlug) => ipcRenderer.invoke('desktop:check-github-update', repoSlug),
  downloadAndInstallUpdate: (payload) =>
    ipcRenderer.invoke('desktop:download-install-update', payload),
  onUpdateProgress: (callback) => {
    const handler = (_event, data) => {
      if (typeof callback === 'function') callback(data);
    };
    ipcRenderer.on('desktop:update-progress', handler);
    return () => ipcRenderer.removeListener('desktop:update-progress', handler);
  },
});
