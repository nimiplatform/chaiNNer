import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  CHAINNER_PROXY_AUTH_HEADER,
  ChaiNNerAuthProxy,
} from './chainner-proxy.js';
import {
  compileChnToRunPayload,
  DEFAULT_CHAINNER_VERSION,
  readChnFile,
  writeChnFile,
  type BackendNodeSchemaLike,
  type ChnSaveData,
  type ParsedChnSaveData,
} from './chn-file.js';

export const NIMI_CHAINNER_API_PREFIX = '/api/nimi-chainner/';

export function isNimiChaiNNerApiPath(pathname: string): boolean {
  return pathname.startsWith(NIMI_CHAINNER_API_PREFIX);
}

export interface ChaiNNerBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly rendererOrigin: string;
  readonly packaged: boolean;
  readonly resourcesPath?: string;
}

export interface ChaiNNerReadyInfo {
  readonly backendUrl: string;
  readonly origin: string;
  readonly host: string;
  readonly port: number;
  readonly upstreamOrigin: string;
  readonly pid: number;
  readonly pythonPath: string;
  readonly pythonVersion: string;
  readonly nodeCount: number;
  readonly chainsDir: string;
}

export interface ChaiNNerProxyAuthConfig {
  readonly host: string;
  readonly origin: string;
  readonly headerName: string;
  readonly token: string;
}

export interface SavedChainSummary {
  readonly name: string;
  readonly relativePath: string;
  readonly fullPath: string;
  readonly sizeBytes: number;
  readonly updatedAt: number;
}

export interface ChaiNNerRunResult {
  readonly type: 'success' | 'error' | 'already-running';
  readonly message?: string;
  readonly exception?: string;
}

async function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      const address = server.address();
      if (!address || typeof address === 'string' || !address.port) {
        server.close(() => reject(new Error('Failed to allocate loopback port for chaiNNer.')));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

function resolveRuntimeLayout(options: ChaiNNerBackendOptions): {
  readonly pythonExe: string;
  readonly runPyPath: string;
} {
  const isWin = process.platform === 'win32';
  const candidates: string[] = [];
  if (options.packaged) {
    const resRoot = options.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    if (resRoot) {
      candidates.push(path.join(resRoot, 'chainner-runtime'));
    }
  }
  candidates.push(path.join(options.appRoot, '.nimi', 'local', 'chainner-runtime'));

  for (const base of candidates) {
    const pythonExe = isWin
      ? path.join(base, 'python', 'python.exe')
      : existsSync(path.join(base, 'python', 'bin', 'python3.11'))
        ? path.join(base, 'python', 'bin', 'python3.11')
        : path.join(base, 'python', 'bin', 'python3');
    const runPyPath = path.join(base, 'backend', 'src', 'run.py');
    if (existsSync(pythonExe) && existsSync(runPyPath)) {
      return { pythonExe, runPyPath };
    }
  }
  throw new Error(
    `Unable to locate portable chaiNNer Python runtime. Checked: ${candidates.join(', ')}. Run pnpm run build:chainner-runtime.`,
  );
}

export function normalizeChainRelativePath(rawName: string): string {
  const trimmed = rawName.trim().replace(/\\/gu, '/');
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('/') || /^[A-Za-z]:/u.test(trimmed)) {
    throw new Error('CHAINNER_INVALID_PATH: Chain filename must be relative without path traversal.');
  }
  const base = path.posix.basename(trimmed);
  if (!base || base === '.' || base === '..') {
    throw new Error('CHAINNER_INVALID_PATH: Invalid chain filename.');
  }
  const clean = base.replace(/[^A-Za-z0-9._ -]/gu, '_');
  return clean.toLowerCase().endsWith('.chn') ? clean : `${clean}.chn`;
}

export class ChaiNNerBackend {
  private readonly options: ChaiNNerBackendOptions;
  private readonly storageDir: string;
  private readonly logsDir: string;
  private readonly chainsDir: string;
  private child?: ChildProcess;
  private proxy?: ChaiNNerAuthProxy;
  private readyInfo?: ChaiNNerReadyInfo;
  private startPromise?: Promise<ChaiNNerReadyInfo>;
  private stopping = false;

  constructor(options: ChaiNNerBackendOptions) {
    this.options = options;
    this.storageDir = path.join(options.userDataDir, 'backend-storage');
    this.logsDir = path.join(options.userDataDir, 'logs');
    this.chainsDir = path.join(options.userDataDir, 'chains');
  }

  getChainsDir(): string {
    mkdirSync(this.chainsDir, { recursive: true });
    return this.chainsDir;
  }

  getHost(): string | undefined {
    return this.readyInfo?.host;
  }

  getOrigin(): string | undefined {
    return this.readyInfo?.origin;
  }

  getProxyAuthConfig(): ChaiNNerProxyAuthConfig | null {
    const info = this.proxy?.getInfo();
    if (!info) return null;
    return {
      host: info.host,
      origin: info.origin,
      headerName: CHAINNER_PROXY_AUTH_HEADER,
      token: info.proxyAuthToken,
    };
  }

  waitForReady(): Promise<ChaiNNerReadyInfo> {
    if (this.readyInfo) return Promise.resolve(this.readyInfo);
    if (!this.startPromise) {
      this.startPromise = this.startInternal().catch((error: unknown) => {
        this.startPromise = undefined;
        throw error;
      });
    }
    return this.startPromise;
  }

  async restart(): Promise<ChaiNNerReadyInfo> {
    await this.stop();
    this.stopping = false;
    return this.waitForReady();
  }

  private async startInternal(): Promise<ChaiNNerReadyInfo> {
    if (this.stopping) {
      throw new Error('chaiNNer backend is stopping.');
    }

    mkdirSync(this.storageDir, { recursive: true });
    mkdirSync(this.logsDir, { recursive: true });
    mkdirSync(this.chainsDir, { recursive: true });

    const { pythonExe, runPyPath } = resolveRuntimeLayout(this.options);
    const upstreamPort = await allocateFreeLoopbackPort();
    const upstreamOrigin = `http://127.0.0.1:${upstreamPort}`;

    const stderrChunks: string[] = [];
    const child = spawn(
      pythonExe,
      [
        '-B',
        '-u',
        '-X',
        'utf8',
        runPyPath,
        String(upstreamPort),
        '--storage-dir',
        this.storageDir,
        '--logs-dir',
        this.logsDir,
      ],
      {
        cwd: path.dirname(runPyPath),
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          PYTHONDONTWRITEBYTECODE: '1',
          PYTHONNOUSERSITE: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
      },
    );
    this.child = child;

    let earlyExitError: Error | null = null;
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk.toString('utf8'));
      if (stderrChunks.length > 50) stderrChunks.shift();
    });
    child.stdout?.on('data', () => {
      // Drain stdout so the pipe never blocks the Python host or worker.
    });
    child.once('error', (err) => {
      earlyExitError = new Error(`Failed spawning chaiNNer Python backend: ${err.message}`);
    });
    child.once('exit', (code, signal) => {
      if (!this.stopping) {
        earlyExitError = new Error(
          `chaiNNer Python backend exited prematurely (code=${String(code)}, signal=${String(signal)}). ${stderrChunks.join('').trim()}`,
        );
      }
    });

    // Wait for both Sanic host `/health` AND worker `/nodes` catalog to be ready.
    const deadline = Date.now() + 60_000;
    let nodeCount = 0;
    let pythonVersion = '3.11.18';
    while (Date.now() < deadline) {
      if (earlyExitError) throw earlyExitError;
      if (this.stopping) throw new Error('chaiNNer backend stopped during startup.');

      try {
        const nodesRes = await fetch(`${upstreamOrigin}/nodes`, {
          signal: AbortSignal.timeout(4_000),
        });
        if (nodesRes.ok) {
          const payload = (await nodesRes.json()) as { nodes?: unknown[] };
          if (Array.isArray(payload.nodes) && payload.nodes.length > 0) {
            nodeCount = payload.nodes.length;
            try {
              const pyRes = await fetch(`${upstreamOrigin}/python-info`, {
                signal: AbortSignal.timeout(2_000),
              });
              if (pyRes.ok) {
                const pyInfo = (await pyRes.json()) as { version?: string };
                if (typeof pyInfo.version === 'string' && pyInfo.version) {
                  pythonVersion = pyInfo.version;
                }
              }
            } catch {
              // Keep default Python version if python-info is unavailable.
            }
            break;
          }
        }
      } catch {
        // Server still booting.
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    if (nodeCount === 0) {
      await this.stop();
      throw new Error(
        `Timed out waiting for chaiNNer Python Sanic backend to load node schemas. ${stderrChunks.join('').trim()}`,
      );
    }

    const proxy = new ChaiNNerAuthProxy({
      upstreamHost: '127.0.0.1',
      upstreamPort,
      allowedRendererOrigin: this.options.rendererOrigin,
    });
    const proxyInfo = await proxy.start();
    this.proxy = proxy;

    const info: ChaiNNerReadyInfo = {
      backendUrl: proxyInfo.origin,
      origin: proxyInfo.origin,
      host: proxyInfo.host,
      port: proxyInfo.port,
      upstreamOrigin,
      pid: child.pid ?? 0,
      pythonPath: pythonExe,
      pythonVersion,
      nodeCount,
      chainsDir: this.chainsDir,
    };
    this.readyInfo = info;
    return info;
  }

  async getNodes(signal?: AbortSignal): Promise<BackendNodeSchemaLike[]> {
    const info = await this.waitForReady();
    const res = await fetch(`${info.upstreamOrigin}/nodes`, { signal });
    if (!res.ok) {
      throw new Error(`Failed fetching /nodes (${res.status})`);
    }
    const payload = (await res.json()) as { nodes?: BackendNodeSchemaLike[] };
    return Array.isArray(payload.nodes) ? payload.nodes : [];
  }

  async runSaveData(saveData: ChnSaveData, signal?: AbortSignal): Promise<ChaiNNerRunResult> {
    const info = await this.waitForReady();
    const schemas = await this.getNodes(signal);
    const compiledNodes = compileChnToRunPayload(saveData, schemas);
    const res = await fetch(`${info.upstreamOrigin}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal,
      body: JSON.stringify({
        data: compiledNodes,
        options: { backendSettings: {} },
        sendBroadcastData: false,
      }),
    });
    const body = (await res.json()) as ChaiNNerRunResult;
    if (!res.ok || body.type !== 'success') {
      throw new Error(body.message || body.exception || `chaiNNer /run failed (${res.status})`);
    }
    return body;
  }

  listSavedChains(): SavedChainSummary[] {
    const dir = this.getChainsDir();
    const entries = readdirSync(dir, { withFileTypes: true });
    const list: SavedChainSummary[] = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.chn')) continue;
      const fullPath = path.join(dir, entry.name);
      const st = statSync(fullPath);
      list.push({
        name: entry.name.replace(/\.chn$/iu, ''),
        relativePath: entry.name,
        fullPath,
        sizeBytes: st.size,
        updatedAt: Math.floor(st.mtimeMs),
      });
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async readSavedChain(relativePath: string): Promise<{
    readonly relativePath: string;
    readonly fullPath: string;
    readonly saveData: ParsedChnSaveData;
  }> {
    const safeRel = normalizeChainRelativePath(relativePath);
    const fullPath = path.join(this.getChainsDir(), safeRel);
    const saveData = await readChnFile(fullPath);
    return { relativePath: safeRel, fullPath, saveData };
  }

  async saveChain(
    relativePath: string,
    saveData: ChnSaveData,
    version: string = DEFAULT_CHAINNER_VERSION,
  ): Promise<{ readonly relativePath: string; readonly fullPath: string }> {
    const safeRel = normalizeChainRelativePath(relativePath);
    const fullPath = path.join(this.getChainsDir(), safeRel);
    await writeChnFile(fullPath, saveData, version);
    return { relativePath: safeRel, fullPath };
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const activeProxy = this.proxy;
    this.proxy = undefined;
    if (activeProxy) {
      await activeProxy.close().catch(() => undefined);
    }

    const activeUpstream = this.readyInfo?.upstreamOrigin;
    const activeChild = this.child;
    this.child = undefined;
    this.readyInfo = undefined;
    this.startPromise = undefined;

    if (activeUpstream) {
      try {
        await fetch(`${activeUpstream}/shutdown`, {
          method: 'POST',
          signal: AbortSignal.timeout(2_000),
        });
      } catch {
        // Proceed with process termination below.
      }
    }

    if (!activeChild || activeChild.exitCode !== null) {
      return;
    }

    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          activeChild.kill('SIGKILL');
        } catch {
          // Ignore already-dead process.
        }
        resolve();
      }, 3_000);
      activeChild.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      try {
        activeChild.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        resolve();
      }
    });
  }
}
