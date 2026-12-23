import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';

export const CHAINNER_PROXY_AUTH_HEADER = 'x-nimi-chainner-proxy-auth';

export interface ChaiNNerAuthProxyOptions {
  readonly upstreamHost: string;
  readonly upstreamPort: number;
  readonly allowedRendererOrigin: string;
  readonly proxyAuthToken?: string;
}

export interface ChaiNNerAuthProxyInfo {
  readonly port: number;
  readonly host: string;
  readonly origin: string;
  readonly proxyAuthToken: string;
}

export interface ElectronProxyRequestContext {
  readonly url: string;
  readonly method: string;
  readonly resourceType?: string;
  readonly webContentsId?: number;
  readonly initiatorOrigin?: string;
  readonly requestHeaders: Record<string, string>;
}

export function getHeaderCaseInsensitive(headers: Record<string, string>, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

export function deleteHeaderCaseInsensitive(headers: Record<string, string>, name: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) delete headers[key];
  }
}

export function shouldAuthorizeElectronProxyRequest(
  details: ElectronProxyRequestContext,
  policy: {
    readonly proxyHost: string;
    readonly proxyOrigin: string;
    readonly rendererOrigin: string;
    readonly allowedWebContentsIds: ReadonlySet<number>;
  },
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(details.url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' || parsed.host.toLowerCase() !== policy.proxyHost.toLowerCase()) {
    return false;
  }

  const originHeader = getHeaderCaseInsensitive(details.requestHeaders, 'origin');
  if (
    originHeader !== undefined
    && originHeader !== policy.rendererOrigin
    && originHeader !== policy.proxyOrigin
  ) {
    return false;
  }

  if (typeof details.webContentsId !== 'number' || !policy.allowedWebContentsIds.has(details.webContentsId)) {
    return false;
  }

  if (
    details.initiatorOrigin !== undefined
    && details.initiatorOrigin !== policy.rendererOrigin
    && details.initiatorOrigin !== policy.proxyOrigin
  ) {
    return false;
  }

  return true;
}

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const digestA = createHash('sha256').update(provided, 'utf8').digest();
  const digestB = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(digestA, digestB);
}

function getSingleHeader(headers: IncomingHttpHeaders, name: string): string | null | 'duplicate' {
  const raw = headers[name.toLowerCase()];
  if (raw === undefined) return null;
  if (Array.isArray(raw)) return raw.length === 1 ? (raw[0] ?? null) : 'duplicate';
  return raw;
}

function sendJsonError(res: ServerResponse, statusCode: number, message: string): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const payload = JSON.stringify({ ok: false, error: message });
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(payload)),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

export class ChaiNNerAuthProxy {
  private readonly upstreamHost: string;
  private readonly upstreamPort: number;
  private readonly allowedRendererOrigin: string;
  private readonly proxyAuthToken: string;
  private server?: http.Server;
  private proxyPort = 0;
  private proxyHost = '';
  private proxyOrigin = '';
  private readonly activeSockets = new Set<Duplex>();
  private closed = false;

  constructor(options: ChaiNNerAuthProxyOptions) {
    this.upstreamHost = options.upstreamHost;
    this.upstreamPort = options.upstreamPort;
    this.allowedRendererOrigin = options.allowedRendererOrigin;
    this.proxyAuthToken = options.proxyAuthToken ?? randomBytes(32).toString('hex');
  }

  getInfo(): ChaiNNerAuthProxyInfo | null {
    if (!this.server || !this.proxyPort || this.closed) return null;
    return {
      port: this.proxyPort,
      host: this.proxyHost,
      origin: this.proxyOrigin,
      proxyAuthToken: this.proxyAuthToken,
    };
  }

  async start(): Promise<ChaiNNerAuthProxyInfo> {
    if (this.closed) {
      throw new Error('Cannot start a closed ChaiNNerAuthProxy.');
    }
    const server = http.createServer((req, res) => {
      this.handleHttpRequest(req, res);
    });
    server.on('connection', (socket) => {
      this.activeSockets.add(socket);
      socket.once('close', () => {
        this.activeSockets.delete(socket);
      });
    });

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
        server.off('error', reject);
        resolve();
      });
    });

    const addr = server.address();
    if (!addr || typeof addr === 'string' || !addr.port) {
      server.close();
      throw new Error('Failed to bind authenticated chaiNNer loopback proxy.');
    }

    this.server = server;
    this.proxyPort = addr.port;
    this.proxyHost = `127.0.0.1:${addr.port}`;
    this.proxyOrigin = `http://${this.proxyHost}`;

    return {
      port: this.proxyPort,
      host: this.proxyHost,
      origin: this.proxyOrigin,
      proxyAuthToken: this.proxyAuthToken,
    };
  }

  private validateProxyToken(req: IncomingMessage): boolean {
    const provided = getSingleHeader(req.headers, CHAINNER_PROXY_AUTH_HEADER);
    if (typeof provided !== 'string' || !provided) return false;
    return timingSafeTokenEqual(provided, this.proxyAuthToken);
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    const hostHeader = getSingleHeader(req.headers, 'host');
    if (typeof hostHeader !== 'string' || hostHeader.trim().toLowerCase() !== this.proxyHost.toLowerCase()) {
      sendJsonError(res, 403, 'Forbidden host header.');
      return;
    }

    const origin = getSingleHeader(req.headers, 'origin');
    if (origin === 'duplicate') {
      sendJsonError(res, 403, 'Invalid Origin header.');
      return;
    }
    const originAllowed = origin === null
      || origin === this.allowedRendererOrigin
      || origin === this.proxyOrigin;
    if (!originAllowed) {
      sendJsonError(res, 403, 'Forbidden cross-origin request.');
      return;
    }

    if ((req.method || 'GET').toUpperCase() === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': origin ?? this.allowedRendererOrigin,
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-allow-headers': 'content-type, accept, cache-control, last-event-id',
        'access-control-max-age': '600',
        vary: 'Origin',
      });
      res.end();
      return;
    }

    if (!this.validateProxyToken(req)) {
      sendJsonError(res, 401, 'Authentication required.');
      return;
    }

    const upstreamHostHeader = `${this.upstreamHost}:${this.upstreamPort}`;
    const headers: http.OutgoingHttpHeaders = {};
    for (const [rawKey, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const key = rawKey.toLowerCase();
      if (
        key === CHAINNER_PROXY_AUTH_HEADER
        || key === 'host'
        || key === 'origin'
        || key === 'connection'
        || key === 'keep-alive'
        || key === 'proxy-connection'
      ) {
        continue;
      }
      headers[key] = value;
    }
    headers.host = upstreamHostHeader;

    const upstreamReq = http.request(
      {
        hostname: this.upstreamHost,
        port: this.upstreamPort,
        method: req.method || 'GET',
        path: req.url || '/',
        headers,
      },
      (upstreamRes) => {
        const outHeaders: http.OutgoingHttpHeaders = {};
        for (const [rawKey, value] of Object.entries(upstreamRes.headers)) {
          if (value === undefined) continue;
          const key = rawKey.toLowerCase();
          if (key === 'access-control-allow-origin' || key === 'access-control-allow-credentials') {
            continue;
          }
          outHeaders[key] = value;
        }
        outHeaders['access-control-allow-origin'] = origin ?? this.allowedRendererOrigin;
        outHeaders.vary = 'Origin';
        if (!outHeaders['x-content-type-options']) {
          outHeaders['x-content-type-options'] = 'nosniff';
        }
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.statusMessage, outHeaders);
        upstreamRes.pipe(res);
      },
    );

    upstreamReq.on('error', () => {
      sendJsonError(res, 502, 'Embedded chaiNNer Python backend unavailable.');
    });

    res.on('close', () => {
      if (!upstreamReq.destroyed) upstreamReq.destroy();
    });

    req.pipe(upstreamReq);
  }

  async close(): Promise<void> {
    this.closed = true;
    const activeServer = this.server;
    this.server = undefined;
    for (const socket of this.activeSockets) {
      try {
        socket.destroy();
      } catch {
        // Ignore already-closed sockets.
      }
    }
    this.activeSockets.clear();
    if (!activeServer) return;
    await new Promise<void>((resolve) => {
      activeServer.close(() => resolve());
    });
  }
}
