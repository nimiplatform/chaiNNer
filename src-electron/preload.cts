import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';

// Install Nimi's protected runtime bridge first so all nimi.shell.* channels remain Kit-owned.
installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

const ALLOWED_INVOKE_CHANNELS = new Set<string>([
  'get-python',
  'get-backend-url',
  'refresh-nodes',
  'dir-select',
  'file-select',
  'file-save-json',
  'file-save-as-json',
  'get-auto-open',
  'owns-backend',
  'restart-backend',
  'relaunch-application',
  'quit-application',
  'open-url',
  'open-save-file',
  'open-dropped-save-file',
  'get-settings',
  'set-settings',
  'fs-read-file',
  'fs-write-file',
  'fs-exists',
  'fs-mkdir',
  'fs-readdir',
  'fs-unlink',
  'fs-access',
  'shell-showItemInFolder',
  'shell-openPath',
  'app-quit',
  'clipboard-writeText',
  'clipboard-readText',
  'clipboard-writeBuffer',
  'clipboard-writeBuffer-fromString',
  'clipboard-readBuffer',
  'clipboard-readBuffer-toString',
  'clipboard-availableFormats',
  'clipboard-readHTML',
  'clipboard-readRTF',
  'clipboard-readImage-and-store',
  'clipboard-writeImage',
  'clipboard-writeImageFromURL',
  'watch-file',
  'watch-files',
  'unwatch-file',
  'unwatch-files',
]);

const ALLOWED_SEND_CHANNELS = new Set<string>([
  'setup-progress',
  'backend-started',
  'file-new',
  'file-open',
  'file-save-as',
  'file-save',
  'file-export-template',
  'start-sleep-blocker',
  'stop-sleep-blocker',
  'update-has-unsaved-changes',
  'update-open-recent-menu',
  'clear-open-recent',
  'window-maximized-change',
  'window-blur',
  'show-collected-information',
  'disable-menu',
  'enable-menu',
  'save-before-exit',
  'exit-after-save',
  'save-before-reboot',
  'reboot-after-save',
  'set-progress-bar',
  'export-viewport',
  'file-changed',
  'get-app-version-sync',
  'get-is-mac-sync',
  'get-is-arm-mac-sync',
  'get-appdata-sync',
  'history-undo',
  'history-redo',
  'cut',
  'copy',
  'paste',
  'duplicate',
  'duplicate-with-input-edges',
  'format-chain',
]);

function assertAllowed(channel: string, allowlist: ReadonlySet<string>): void {
  if (typeof channel !== 'string' || channel.startsWith('nimi.') || !allowlist.has(channel)) {
    throw new Error(`Blocked unauthorized Electron IPC channel: ${String(channel)}`);
  }
}

const appVersion = ipcRenderer.sendSync('get-app-version-sync') as string;
const isMac = ipcRenderer.sendSync('get-is-mac-sync') as boolean;
const isArmMac = ipcRenderer.sendSync('get-is-arm-mac-sync') as boolean;
const appDataPath = ipcRenderer.sendSync('get-appdata-sync') as string;

contextBridge.exposeInMainWorld('appConstants', {
  appVersion,
  isMac,
  isArmMac,
  appDataPath,
});

contextBridge.exposeInMainWorld('electronFileUtils', {
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
});

contextBridge.exposeInMainWorld('unsafeIpcRenderer', {
  invoke: (channel: string, ...args: unknown[]) => {
    assertAllowed(channel, ALLOWED_INVOKE_CHANNELS);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    return ipcRenderer.on(channel, listener);
  },
  once: (channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    return ipcRenderer.once(channel, listener);
  },
  postMessage: (channel: string, message: unknown, transfer?: MessagePort[]) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    ipcRenderer.postMessage(channel, message, transfer);
  },
  removeAllListeners: (channel: string) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    return ipcRenderer.removeAllListeners(channel);
  },
  removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    return ipcRenderer.removeListener(channel, listener);
  },
  send: (channel: string, ...args: unknown[]) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    ipcRenderer.send(channel, ...args);
  },
  sendSync: (channel: string, ...args: unknown[]) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    return ipcRenderer.sendSync(channel, ...args);
  },
  sendToHost: (channel: string, ...args: unknown[]) => {
    assertAllowed(channel, ALLOWED_SEND_CHANNELS);
    ipcRenderer.sendToHost(channel, ...args);
  },
});
