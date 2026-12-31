/* eslint-disable @typescript-eslint/no-var-requires */
'use strict';

const { app, BrowserWindow, ipcMain, screen } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');

const APP_PORT = Number(process.env.PORT || 3000);
const BRIDGE_PORT = Number(process.env.BRIDGE_PORT || 8080);
const CASPAR_HOST = process.env.CASPAR_HOST || '127.0.0.1';
const CASPAR_PORT = Number(process.env.CASPAR_PORT || 5250);
const LOCAL_HOST = '127.0.0.1';

const VALID_TARGETS = new Set(['pgm', 'pvw']);
const VALID_MODES = new Set(['clean', 'overlay', 'monitor']);

/** @type {import('node:child_process').ChildProcess | null} */
let webServerProc = null;
/** @type {import('node:child_process').ChildProcess | null} */
let bridgeServerProc = null;
/** @type {import('node:child_process').ChildProcess | null} */
let casparProc = null;
/** @type {BrowserWindow | null} */
let mainWindow = null;

function getAppBaseDir() {
  return app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : path.resolve(__dirname, '..');
}

function getResourcePath(...parts) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, ...parts);
  }
  return path.resolve(__dirname, '..', ...parts);
}

function findAvailablePort(startPort) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => resolve(findAvailablePort(startPort + 1)));
    server.listen(startPort, LOCAL_HOST, () => {
      const addr = server.address();
      const chosen = typeof addr === 'object' && addr ? addr.port : startPort;
      server.close(() => resolve(chosen));
    });
  });
}

function waitForHttp(url, timeoutMs = 15000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - started >= timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
          return;
        }
        setTimeout(attempt, 200);
      });
      req.setTimeout(1500, () => req.destroy());
    };
    attempt();
  });
}

function spawnNodeScript(scriptPath, extraEnv) {
  if (!fs.existsSync(scriptPath)) {
    throw new Error(`Missing bundled server script: ${scriptPath}`);
  }
  const child = spawn(process.execPath, [scriptPath], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
    windowsHide: true,
  });
  child.stdout?.on('data', (chunk) => process.stdout.write(`[svc] ${chunk}`));
  child.stderr?.on('data', (chunk) => process.stderr.write(`[svc-err] ${chunk}`));
  return child;
}

function maybeStartBundledCasparCG() {
  const configured = (process.env.CASPAR_EXE_PATH || '').trim();
  const candidates = [
    ...(configured ? [path.resolve(configured)] : []),
    getResourcePath('casparcg', 'casparcg.exe'),
    path.join(path.dirname(process.execPath), 'casparcg', 'casparcg.exe'),
  ];
  const exePath = candidates.find((p) => fs.existsSync(p));
  if (!exePath) return;

  const cwd = path.dirname(exePath);
  const configArg = path.join(cwd, 'casparcg.config');
  const args = fs.existsSync(configArg) ? [configArg] : [];
  casparProc = spawn(exePath, args, {
    cwd,
    stdio: 'ignore',
    shell: false,
    windowsHide: false,
  });
  casparProc.on('exit', () => {
    casparProc = null;
  });
}

function stopChildren() {
  for (const proc of [bridgeServerProc, webServerProc, casparProc]) {
    if (proc && !proc.killed) {
      try {
        proc.kill();
      } catch {
        // Ignore termination errors during shutdown
      }
    }
  }
  bridgeServerProc = null;
  webServerProc = null;
  casparProc = null;
}

function createMainWindow(webPort, bridgePort) {
  const preloadPath = path.join(__dirname, 'preload.cjs');
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    backgroundColor: '#0b0d10',
    title: 'Spliter — CasparCG & Multi-NDI Broadcast Studio',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [`--spliter-bridge-port=${bridgePort}`],
    },
  });

  win.loadURL(`http://${LOCAL_HOST}:${webPort}/`);
  win.on('closed', () => {
    mainWindow = null;
  });

  // Safe handler for secondary standalone output windows requested via IPC
  ipcMain.removeHandler('spliter:get-runtime-info');
  ipcMain.handle('spliter:get-runtime-info', () => ({
    isDesktop: true,
    appVersion: app.getVersion(),
    webUrl: `http://${LOCAL_HOST}:${webPort}`,
    syncUrl: `ws://${LOCAL_HOST}:${webPort}/sync`,
    bridgeUrl: `ws://${LOCAL_HOST}:${bridgePort}`,
    casparHost: CASPAR_HOST,
    casparPort: CASPAR_PORT,
  }));

  ipcMain.removeHandler('spliter:get-displays');
  ipcMain.handle('spliter:get-displays', () =>
    screen.getAllDisplays().map((d, idx) => ({
      id: String(d.id),
      label: `Display ${idx + 1} (${d.bounds.width}x${d.bounds.height})`,
      bounds: d.bounds,
      primary: d.id === screen.getPrimaryDisplay().id,
    })),
  );

  ipcMain.removeHandler('spliter:open-output-window');
  ipcMain.handle('spliter:open-output-window', (_event, opts) => {
    const target = typeof opts?.target === 'string' && VALID_TARGETS.has(opts.target) ? opts.target : 'pgm';
    const mode = typeof opts?.mode === 'string' && VALID_MODES.has(opts.mode) ? opts.mode : 'clean';
    const displayId = typeof opts?.displayId === 'string' ? opts.displayId : null;
    const fullscreen = Boolean(opts?.fullscreen);

    const displays = screen.getAllDisplays();
    const chosenDisplay =
      (displayId && displays.find((d) => String(d.id) === displayId)) ||
      (displays.length > 1 ? displays[1] : displays[0]);

    const bounds = chosenDisplay ? chosenDisplay.bounds : { x: 40, y: 40, width: 1280, height: 720 };
    const outWin = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: fullscreen ? bounds.width : Math.min(1280, bounds.width),
      height: fullscreen ? bounds.height : Math.min(720, bounds.height),
      frame: !fullscreen,
      transparent: mode === 'overlay',
      backgroundColor: mode === 'overlay' ? '#00000000' : '#07090d',
      title: `${target.toUpperCase()} ${mode.toUpperCase()} — Spliter`,
      autoHideMenuBar: true,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    if (fullscreen) {
      outWin.setFullScreen(true);
    }
    const query = `output=${encodeURIComponent(target)}&mode=${encodeURIComponent(mode)}&transport=ws`;
    outWin.loadURL(`http://${LOCAL_HOST}:${webPort}/?${query}`);
    return { ok: true, target, mode };
  });

  return win;
}

async function bootstrap() {
  const webPort = await findAvailablePort(APP_PORT);
  const bridgePort = await findAvailablePort(BRIDGE_PORT);

  const serverBundle = path.join(app.isPackaged ? path.join(process.resourcesPath, 'dist-server') : path.resolve(__dirname, '../dist-server'), 'server.cjs');
  const bridgeBundle = path.join(app.isPackaged ? path.join(process.resourcesPath, 'dist-server') : path.resolve(__dirname, '../dist-server'), 'bridge.cjs');
  const staticDir = app.isPackaged
    ? path.join(process.resourcesPath, 'dist')
    : path.resolve(__dirname, '../dist');

  // Preserve baseDir lookup reference for debugging
  void getAppBaseDir();

  bridgeServerProc = spawnNodeScript(bridgeBundle, {
    NODE_ENV: 'production',
    BRIDGE_HOST: process.env.BRIDGE_HOST || LOCAL_HOST,
    BRIDGE_PORT: String(bridgePort),
    CASPAR_HOST,
    CASPAR_PORT: String(CASPAR_PORT),
    CASPAR_OVERLAY_URL: `http://${LOCAL_HOST}:${webPort}/?output=pgm&mode=overlay`,
  });

  webServerProc = spawnNodeScript(serverBundle, {
    NODE_ENV: 'production',
    HOST: LOCAL_HOST,
    PORT: String(webPort),
    STATIC_DIR: staticDir,
  });

  maybeStartBundledCasparCG();

  await Promise.all([
    waitForHttp(`http://${LOCAL_HOST}:${webPort}/api/sync/status`).catch(() => {}),
    waitForHttp(`http://${LOCAL_HOST}:${bridgePort}/health`).catch(() => {}),
  ]);

  mainWindow = createMainWindow(webPort, bridgePort);
}

app.whenReady().then(bootstrap).catch((err) => {
  console.error('[electron] startup failed:', err);
  stopChildren();
  app.quit();
});

app.on('before-quit', stopChildren);
app.on('window-all-closed', () => {
  stopChildren();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
