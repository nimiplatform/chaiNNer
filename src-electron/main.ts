import fs from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  net,
  powerSaveBlocker,
  protocol,
  session,
  shell,
  webContents,
} from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import {
  ChaiNNerBackend,
  isNimiChaiNNerApiPath,
} from './backend.js';
import {
  CHAINNER_PROXY_AUTH_HEADER,
  deleteHeaderCaseInsensitive,
  shouldAuthorizeElectronProxyRequest,
} from './chainner-proxy.js';
import { ChaiNNerChainsCompanion } from './chains-companion.js';
import {
  DEFAULT_CHAINNER_VERSION,
  readChnFile,
  writeChnFile,
  type ChnSaveData,
} from './chn-file.js';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronAppChromeHost,
  isAllowedElectronRendererUrl,
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const APP_ID = 'io.github.nimiplatform.chainner';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.chainner';
const APP_VERSION = DEFAULT_CHAINNER_VERSION;
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
const appIconPath = path.join(
  currentDir,
  process.platform === 'win32'
    ? 'app-icon.ico'
    : process.platform === 'darwin'
      ? 'app-icon-macos.png'
      : 'app-icon.png',
);
if (IS_PRODUCTION_BUNDLE && !existsSync(appIconPath)) {
  throw new Error('Packaged App icon is missing.');
}
const windowIcon = existsSync(appIconPath) ? appIconPath : undefined;
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = 'https://chainner.invalid/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];

let resettingRenderer = false;
let quitting = false;
let shutdownCompleted = false;
let backend: ChaiNNerBackend | undefined;
let chainsCompanion: ChaiNNerChainsCompanion | undefined;
let mainWindow: BrowserWindow | undefined;
let sleepBlockerId: number | undefined;
const allowedWebContentsIds = new Set<number>();

app.setName('chaiNNer');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}

const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'chaiNNer', version: APP_VERSION },
  allowedRendererUrls,
  app,
  titleBarStyle: 'native',
  menu: {
    buildFromTemplate: (template) => Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
    setApplicationMenu: (menu) => Menu.setApplicationMenu(menu as Electron.Menu | null),
  },
});

protocol.registerSchemesAsPrivileged([
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
]);

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function safeParseUrl(rawUrl: string): URL | null {
  try {
    return new URL(rawUrl);
  } catch {
    return null;
  }
}

function defaultChainnerSettings(): Record<string, unknown> {
  return {
    useSystemPython: false,
    systemPythonLocation: '',
    theme: 'default-dark',
    language: 'en',
    checkForUpdatesOnStartup: false,
    startupTemplate: '',
    animateChain: true,
    snapToGrid: false,
    snapToGridAmount: 16,
    viewportExportPadding: 20,
    showMinimap: false,
    experimentalFeatures: false,
    hardwareAcceleration: false,
    allowMultipleInstances: false,
    lastWindowSize: { maximized: false, width: 1420, height: 900 },
    favoriteNodes: [],
    packageSettings: {},
    storage: {},
  };
}

function settingsFilePath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function readLocalSettings(): Record<string, unknown> {
  const defaults = defaultChainnerSettings();
  const filePath = settingsFilePath();
  if (!existsSync(filePath)) return defaults;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
    return { ...defaults, ...parsed, checkForUpdatesOnStartup: false };
  } catch {
    return defaults;
  }
}

function writeLocalSettings(settings: Record<string, unknown>): void {
  const filePath = settingsFilePath();
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify({ ...settings, checkForUpdatesOnStartup: false }, null, 2)}\n`, 'utf8');
}

function jsonApiResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "sandbox; default-src 'none'",
      'x-content-type-options': 'nosniff',
    },
  });
}

async function handleNimiChaiNNerApi(pathname: string, request: Request): Promise<Response> {
  if (!backend) {
    return jsonApiResponse({ ok: false, error: 'Embedded chaiNNer Python backend is not running.' }, 503);
  }

  try {
    if (pathname === '/api/nimi-chainner/runtime-info' && request.method === 'GET') {
      const info = await backend.waitForReady();
      return jsonApiResponse({
        ok: true,
        backendUrl: info.backendUrl,
        pythonVersion: info.pythonVersion,
        nodeCount: info.nodeCount,
        chainsDir: info.chainsDir,
      });
    }

    if (pathname === '/api/nimi-chainner/node-schemas' && request.method === 'GET') {
      const nodes = await backend.getNodes(request.signal);
      return jsonApiResponse({
        ok: true,
        nodes: nodes.map((n) => ({
          schemaId: n.schemaId,
          kind: n.kind,
          inputs: n.inputs.map((i) => ({ id: i.id, def: i.def })),
          outputs: n.outputs.map((o) => ({ id: o.id })),
        })),
      });
    }

    if (pathname === '/api/nimi-chainner/chains/save-and-open' && request.method === 'POST') {
      const body = (await request.json()) as {
        name?: unknown;
        saveData?: unknown;
      } | null;
      if (typeof body?.name !== 'string' || !body.name.trim()) {
        return jsonApiResponse({ ok: false, error: 'A valid chain filename is required.' }, 400);
      }
      if (!body.saveData || typeof body.saveData !== 'object' || Array.isArray(body.saveData)) {
        return jsonApiResponse({ ok: false, error: 'A valid chaiNNer saveData payload is required.' }, 400);
      }
      const saveData = body.saveData as ChnSaveData;
      const saved = await backend.saveChain(body.name, saveData, APP_VERSION);
      const parsed = await readChnFile(saved.fullPath);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('file-open', {
          kind: 'Success',
          path: saved.fullPath,
          saveData: parsed,
        });
      }
      return jsonApiResponse({ ok: true, path: saved.fullPath, relativePath: saved.relativePath });
    }

    if (pathname === '/api/nimi-chainner/open-chains-dir' && request.method === 'POST') {
      await shell.openPath(backend.getChainsDir());
      return jsonApiResponse({ ok: true, chainsDir: backend.getChainsDir() });
    }

    return jsonApiResponse({ ok: false, error: 'Unknown chaiNNer host API endpoint.' }, 404);
  } catch (error) {
    return jsonApiResponse(
      { ok: false, error: error instanceof Error ? error.message : 'chaiNNer host API request failed.' },
      400,
    );
  }
}

function registerChaiNNerIpcHandlers(): void {
  let currentSettings = readLocalSettings();

  ipcMain.on('get-app-version-sync', (event) => {
    event.returnValue = APP_VERSION;
  });
  ipcMain.on('get-is-mac-sync', (event) => {
    event.returnValue = process.platform === 'darwin';
  });
  ipcMain.on('get-is-arm-mac-sync', (event) => {
    event.returnValue = process.platform === 'darwin' && process.arch === 'arm64';
  });
  ipcMain.on('get-appdata-sync', (event) => {
    event.returnValue = app.getPath('userData');
  });

  ipcMain.handle('get-backend-url', async () => {
    if (!backend) throw new Error('Backend is not initialized.');
    const info = await backend.waitForReady();
    return info.backendUrl;
  });

  ipcMain.handle('get-python', async () => {
    if (!backend) throw new Error('Backend is not initialized.');
    const info = await backend.waitForReady();
    return { python: info.pythonPath, version: info.pythonVersion };
  });

  ipcMain.handle('refresh-nodes', () => false);
  ipcMain.handle('owns-backend', () => true);
  ipcMain.handle('get-auto-open', () => undefined);

  ipcMain.handle('restart-backend', async () => {
    if (!backend) return;
    await backend.restart();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('backend-started');
    }
  });

  ipcMain.handle('relaunch-application', () => {
    app.relaunch();
    app.exit(0);
  });

  ipcMain.handle('quit-application', () => {
    app.quit();
  });
  ipcMain.handle('app-quit', () => {
    app.quit();
  });

  ipcMain.handle('get-settings', () => currentSettings);
  ipcMain.handle('set-settings', (_event, newSettings: Record<string, unknown>) => {
    currentSettings = { ...currentSettings, ...newSettings, checkForUpdatesOnStartup: false };
    try {
      writeLocalSettings(currentSettings);
    } catch (error) {
      process.stderr.write(`[chainner-settings] ${error instanceof Error ? error.message : String(error)}\n`);
    }
  });

  ipcMain.handle('dir-select', async (_event, dirPath?: string) => {
    const win = mainWindow;
    const opts: Electron.OpenDialogOptions = {
      defaultPath: dirPath || app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    };
    return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
  });

  ipcMain.handle(
    'file-select',
    async (_event, filters: Electron.FileFilter[], allowMultiple = false, dirPath?: string) => {
      const win = mainWindow;
      const opts: Electron.OpenDialogOptions = {
        filters,
        defaultPath: dirPath || app.getPath('documents'),
        properties: allowMultiple ? ['openFile', 'multiSelections'] : ['openFile'],
      };
      return win ? dialog.showOpenDialog(win, opts) : dialog.showOpenDialog(opts);
    },
  );

  ipcMain.handle('file-save-json', async (_event, saveData: ChnSaveData, savePath: string) => {
    await writeChnFile(savePath, saveData, APP_VERSION);
  });

  ipcMain.handle('file-save-as-json', async (_event, saveData: ChnSaveData, defaultPath?: string) => {
    const win = mainWindow;
    const opts: Electron.SaveDialogOptions = {
      title: 'Save Chain File',
      filters: [{ name: 'Chain File', extensions: ['chn'] }],
      defaultPath: defaultPath || backend?.getChainsDir() || app.getPath('documents'),
    };
    const { canceled, filePath } = win
      ? await dialog.showSaveDialog(win, opts)
      : await dialog.showSaveDialog(opts);
    if (!canceled && filePath) {
      await writeChnFile(filePath, saveData, APP_VERSION);
      return { kind: 'Success', path: filePath };
    }
    return { kind: 'Canceled' };
  });

  ipcMain.handle('open-save-file', async (_event, filePath: string) => {
    try {
      const saveData = await readChnFile(filePath);
      return { kind: 'Success', path: filePath, saveData };
    } catch (error) {
      return { kind: 'Error', path: filePath, error: String(error) };
    }
  });

  ipcMain.handle('open-dropped-save-file', async (_event, filePath: string) => {
    try {
      const saveData = await readChnFile(filePath);
      mainWindow?.webContents.send('file-open', { kind: 'Success', path: filePath, saveData });
    } catch (error) {
      mainWindow?.webContents.send('file-open', { kind: 'Error', path: filePath, error: String(error) });
    }
  });

  ipcMain.handle('open-url', async (_event, url: string) => {
    if (isSafeExternalUrl(url)) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('fs-read-file', (_event, filePath: string, options: BufferEncoding | { encoding: BufferEncoding }) =>
    fs.readFile(filePath, options as BufferEncoding));
  ipcMain.handle('fs-write-file', (_event, filePath: string, data: string | Uint8Array, options?: BufferEncoding) =>
    fs.writeFile(filePath, data, options));
  ipcMain.handle('fs-exists', (_event, targetPath: string) => existsSync(targetPath));
  ipcMain.handle('fs-mkdir', (_event, targetPath: string, options?: { recursive?: boolean }) =>
    fs.mkdir(targetPath, options));
  ipcMain.handle('fs-readdir', (_event, targetPath: string) => fs.readdir(targetPath));
  ipcMain.handle('fs-unlink', (_event, targetPath: string) => fs.unlink(targetPath));
  ipcMain.handle('fs-access', (_event, targetPath: string) => fs.access(targetPath));

  ipcMain.handle('shell-showItemInFolder', (_event, fullPath: string) => {
    shell.showItemInFolder(fullPath);
  });
  ipcMain.handle('shell-openPath', (_event, fullPath: string) => shell.openPath(fullPath));

  const customClipboardBuffers = new Map<string, Buffer>();

  const toOsClipboardMime = (format: string): string =>
    format.includes('/') ? format : `electron application/osclipboard;format="${format.replace(/"/gu, '')}"`;

  ipcMain.handle('clipboard-writeText', (_event, text: string) => clipboard.writeText(text));
  ipcMain.handle('clipboard-readText', () => clipboard.readText());
  ipcMain.handle('clipboard-writeBuffer', async (_event, format: string, buffer: Uint8Array) => {
    const bytes = Buffer.from(buffer);
    customClipboardBuffers.set(format, bytes);
    try {
      await clipboard.write([new ClipboardItem({ [toOsClipboardMime(format)]: new Blob([bytes]) })]);
    } catch {
      // Custom format already preserved in-process for node copy/paste.
    }
  });
  ipcMain.handle('clipboard-writeBuffer-fromString', async (_event, format: string, text: string) => {
    const bytes = Buffer.from(text, 'utf8');
    customClipboardBuffers.set(format, bytes);
    try {
      await clipboard.write([new ClipboardItem({ [toOsClipboardMime(format)]: new Blob([bytes]) })]);
    } catch {
      // Custom format already preserved in-process for node copy/paste.
    }
  });
  ipcMain.handle('clipboard-readBuffer', async (_event, format: string) => {
    try {
      const items = await clipboard.read();
      const mime = toOsClipboardMime(format);
      for (const item of items) {
        if (item.types.includes(mime)) {
          const blob = await item.getType(mime);
          if (blob instanceof Blob) {
            return Buffer.from(await blob.arrayBuffer());
          }
        }
      }
    } catch {
      // Fall back to in-process custom format buffer below.
    }
    return customClipboardBuffers.get(format) ?? Buffer.alloc(0);
  });
  ipcMain.handle('clipboard-readBuffer-toString', async (_event, format: string) => {
    try {
      const items = await clipboard.read();
      const mime = toOsClipboardMime(format);
      for (const item of items) {
        if (item.types.includes(mime)) {
          const blob = await item.getType(mime);
          if (blob instanceof Blob) {
            return Buffer.from(await blob.arrayBuffer()).toString('utf8');
          }
        }
      }
    } catch {
      // Fall back to in-process custom format buffer below.
    }
    return (customClipboardBuffers.get(format) ?? Buffer.alloc(0)).toString('utf8');
  });
  ipcMain.handle('clipboard-availableFormats', async () => {
    const formats = new Set<string>(customClipboardBuffers.keys());
    try {
      const items = await clipboard.read();
      for (const item of items) {
        for (const t of item.types) formats.add(t);
      }
    } catch {
      // Ignore platform clipboard read errors.
    }
    return [...formats];
  });
  ipcMain.handle('clipboard-readHTML', async () => {
    try {
      const items = await clipboard.read();
      for (const item of items) {
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html');
          if (blob instanceof Blob) return await blob.text();
        }
      }
    } catch {
      // Ignore if no HTML on clipboard.
    }
    return '';
  });
  ipcMain.handle('clipboard-readRTF', async () => {
    try {
      const items = await clipboard.read();
      for (const item of items) {
        if (item.types.includes('text/rtf')) {
          const blob = await item.getType('text/rtf');
          if (blob instanceof Blob) return await blob.text();
        }
      }
    } catch {
      // Ignore if no RTF on clipboard.
    }
    return '';
  });
  ipcMain.handle('clipboard-readImage-and-store', async () => {
    const outDir = path.join(os.tmpdir(), 'chaiNNer-clipboard');
    mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `clipboard-${Date.now()}.png`);
    const items = await clipboard.read();
    for (const item of items) {
      const pngType = item.types.find((t) => t === 'image/png' || t.startsWith('image/'));
      if (pngType) {
        const blob = await item.getType(pngType);
        if (blob instanceof Blob) {
          const raw = Buffer.from(await blob.arrayBuffer());
          const pngBytes = pngType === 'image/png' ? raw : nativeImage.createFromBuffer(raw).toPNG();
          await fs.writeFile(outPath, pngBytes);
          return outPath;
        }
      }
    }
    return '';
  });
  ipcMain.handle('clipboard-writeImage', async (_event, image: Electron.NativeImage) => {
    const pngBytes = image.toPNG();
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(pngBytes)], { type: 'image/png' }) })]);
  });
  ipcMain.handle('clipboard-writeImageFromURL', async (_event, url: string) => {
    const img = nativeImage.createFromDataURL(url);
    const pngBytes = img.toPNG();
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(pngBytes)], { type: 'image/png' }) })]);
  });

  ipcMain.handle('watch-file', () => undefined);
  ipcMain.handle('watch-files', () => undefined);
  ipcMain.handle('unwatch-file', () => undefined);
  ipcMain.handle('unwatch-files', () => undefined);

  ipcMain.on('start-sleep-blocker', () => {
    if (sleepBlockerId === undefined) {
      sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  });
  ipcMain.on('stop-sleep-blocker', () => {
    if (sleepBlockerId !== undefined && powerSaveBlocker.isStarted(sleepBlockerId)) {
      powerSaveBlocker.stop(sleepBlockerId);
    }
    sleepBlockerId = undefined;
  });
  ipcMain.on('set-progress-bar', (_event, progress: number | null) => {
    mainWindow?.setProgressBar(progress ?? -1);
  });
  ipcMain.on('update-has-unsaved-changes', () => undefined);
  ipcMain.on('update-open-recent-menu', () => undefined);
  ipcMain.on('disable-menu', () => undefined);
  ipcMain.on('enable-menu', () => undefined);
  ipcMain.on('exit-after-save', () => app.quit());
  ipcMain.on('reboot-after-save', () => {
    app.relaunch();
    app.exit(0);
  });
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) {
    app.dock?.setIcon(windowIcon);
  }

  const renderer = new URL(rendererUrl);
  backend = new ChaiNNerBackend({
    appRoot,
    userDataDir: app.getPath('userData'),
    rendererOrigin: renderer.origin,
    packaged: IS_PRODUCTION_BUNDLE,
  });
  void backend.waitForReady().then(
    (info) => {
      process.stdout.write(
        `[chainner-backend] Ready Python ${info.pythonVersion} on ${info.origin} (pid=${info.pid}, nodes=${info.nodeCount})\n`,
      );
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('backend-started');
      }
    },
    (error: unknown) => {
      process.stderr.write(`[chainner-backend] ${error instanceof Error ? error.message : String(error)}\n`);
    },
  );

  registerChaiNNerIpcHandlers();

  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    onSessionReady: (services) => {
      chainsCompanion?.stop();
      if (!backend) return;
      const nextCompanion = new ChaiNNerChainsCompanion(services.integration, backend);
      chainsCompanion = nextCompanion;
      void nextCompanion.serve().catch((error: unknown) => {
        process.stderr.write(
          `[chainner-chains-companion] ${error instanceof Error ? error.message : 'Unavailable'}\n`,
        );
      });
    },
    onSessionInvalidated: () => {
      chainsCompanion?.stop();
      chainsCompanion = undefined;
      resetAccountScopedRenderer();
    },
  });

  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['http://127.0.0.1/*'] },
    (details, callback) => {
      const proxyAuth = backend?.getProxyAuthConfig();
      const parsed = safeParseUrl(details.url);
      if (!proxyAuth || !parsed || parsed.host.toLowerCase() !== proxyAuth.host.toLowerCase()) {
        callback({ requestHeaders: details.requestHeaders });
        return;
      }

      const requestHeaders = { ...details.requestHeaders };
      deleteHeaderCaseInsensitive(requestHeaders, CHAINNER_PROXY_AUTH_HEADER);

      const authorized = shouldAuthorizeElectronProxyRequest(
        {
          url: details.url,
          method: details.method,
          resourceType: details.resourceType,
          webContentsId: details.webContentsId,
          initiatorOrigin: details.initiatorOrigin,
          requestHeaders,
        },
        {
          proxyHost: proxyAuth.host,
          proxyOrigin: proxyAuth.origin,
          rendererOrigin: renderer.origin,
          allowedWebContentsIds,
        },
      );

      if (!authorized) {
        callback({ cancel: true });
        return;
      }

      requestHeaders[proxyAuth.headerName] = proxyAuth.token;
      callback({ requestHeaders });
    },
  );

  protocol.handle(renderer.protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);

    if (developmentRendererUrl && backend?.getHost() && url.host === backend.getHost()) {
      const proxyAuth = backend.getProxyAuthConfig();
      if (!proxyAuth) return new Response(null, { status: 503 });
      const reqOrigin = request.headers.get('origin');
      if (reqOrigin && reqOrigin !== renderer.origin && reqOrigin !== proxyAuth.origin) {
        return new Response(null, { status: 403 });
      }
      const headers = new Headers(request.headers);
      headers.delete(CHAINNER_PROXY_AUTH_HEADER);
      headers.set(proxyAuth.headerName, proxyAuth.token);
      const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null;
      return net.fetch(
        request.url,
        {
          method: request.method,
          headers,
          ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
          redirect: 'manual',
          bypassCustomProtocolHandlers: true,
        } as Parameters<typeof net.fetch>[1],
      );
    }

    if (url.host !== renderer.host) {
      return new Response(null, { status: 403 });
    }

    const origin = request.headers.get('origin');
    const isCrossSite = (origin && origin !== renderer.origin)
      || request.headers.get('sec-fetch-site') === 'cross-site';

    if (isNimiChaiNNerApiPath(url.pathname)) {
      if (isCrossSite) return new Response(null, { status: 403 });
      return handleNimiChaiNNerApi(url.pathname, request);
    }

    if (developmentRendererUrl) {
      return net.fetch(request, { bypassCustomProtocolHandlers: true });
    }

    const baseDir = path.join(appRoot, 'dist', 'renderer');
    let requestedPath: string;
    try {
      requestedPath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    if (requestedPath.includes('\0')) {
      return new Response(null, { status: 400 });
    }
    const resolvedFile = path.resolve(baseDir, `.${requestedPath}`);
    const normalizedBase = path.resolve(baseDir);
    const within = process.platform === 'win32'
      ? resolvedFile.toLowerCase().startsWith(`${normalizedBase.toLowerCase()}${path.sep}`)
      : resolvedFile.startsWith(`${normalizedBase}${path.sep}`);
    if (within && existsSync(resolvedFile) && statSync(resolvedFile).isFile()) {
      return net.fetch(pathToFileURL(resolvedFile).href);
    }
    return new Response(null, { status: 404 });
  });

  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !resettingRenderer && BrowserWindow.getAllWindows().length === 0) {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  quitting = true;
  chainsCompanion?.stop();
  chainsCompanion = undefined;
  const activeBackend = backend;
  if (!activeBackend || shutdownCompleted) return;
  event.preventDefault();
  backend = undefined;
  void activeBackend.stop().finally(() => {
    shutdownCompleted = true;
    app.exit(0);
  });
});

function resetAccountScopedRenderer(): void {
  const windows = BrowserWindow.getAllWindows();
  if (quitting || windows.length === 0) return;
  resettingRenderer = true;
  try {
    for (const win of windows) {
      win.destroy();
    }
    void createMainWindow().catch((error: unknown) => {
      process.stderr.write(`[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}\n`);
    });
  } finally {
    resettingRenderer = false;
  }
}

async function createMainWindow(): Promise<void> {
  const renderer = new URL(rendererUrl);
  const win = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 720,
    minHeight: 560,
    title: 'chaiNNer',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;
  const wcId = win.webContents.id;
  allowedWebContentsIds.add(wcId);
  win.webContents.once('destroyed', () => {
    allowedWebContentsIds.delete(wcId);
    if (mainWindow === win) mainWindow = undefined;
  });

  win.on('maximize', () => win.webContents.send('window-maximized-change', true));
  win.on('unmaximize', () => win.webContents.send('window-maximized-change', false));
  win.on('blur', () => win.webContents.send('window-blur'));

  chromeHost.bindWindow(win);

  win.webContents.setWindowOpenHandler(({ url }) => {
    const parsed = safeParseUrl(url);
    if (parsed && parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const parsed = safeParseUrl(url);
    if (
      !parsed
      || !isAllowedElectronRendererUrl(url, allowedRendererUrls)
      || isNimiChaiNNerApiPath(parsed.pathname)
    ) {
      event.preventDefault();
      if (parsed && parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    }
  });

  try {
    await win.loadURL(rendererUrl);
  } catch (error) {
    if (!win.isDestroyed()) throw error;
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevelopmentRendererArgument = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevelopmentRendererArgument) {
    throw new Error('The production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) return '';
  if (values.length !== 1) throw new Error('Nimi development renderer URL must be singular.');
  const selected = values[0];
  if (!selected) throw new Error('Nimi development renderer URL is missing.');
  const raw = selected.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())
    || !parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}
