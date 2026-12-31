'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const portArg = process.argv.find((arg) => arg.startsWith('--spliter-bridge-port='));
const parsedPort = portArg ? Number(portArg.split('=')[1]) : 8080;
const bridgePort = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 8080;

contextBridge.exposeInMainWorld('spliterDesktop', {
  isDesktop: true,
  bridgeUrl: `ws://127.0.0.1:${bridgePort}`,
  getRuntimeInfo: () => ipcRenderer.invoke('spliter:get-runtime-info'),
  getDisplays: () => ipcRenderer.invoke('spliter:get-displays'),
  openOutputWindow: (opts) => ipcRenderer.invoke('spliter:open-output-window', opts),
});
