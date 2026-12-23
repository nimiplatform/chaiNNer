import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ChaiNNerBackend } from '../../src-electron/backend.js';
import { ChaiNNerChainsCompanion } from '../../src-electron/chains-companion.js';
import type { ChnSaveData } from '../../src-electron/chn-file.js';
import { SaveFile } from '../../src/main/SaveFile.js';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function createTestPng(filePath: string, width: number, height: number): void {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const bright = x < width / 2 ? 255 : 0;
      png.data[idx] = bright;
      png.data[idx + 1] = y < height / 2 ? 200 : 40;
      png.data[idx + 2] = (x + y) % 2 === 0 ? 180 : 60;
      png.data[idx + 3] = 255;
    }
  }
  writeFileSync(filePath, PNG.sync.write(png));
}

describe('chaiNNer real Python Sanic + chaiNNer_standard E2E', () => {
  let userDataDir: string;
  let ioDir: string;
  let backend: ChaiNNerBackend;

  beforeAll(async () => {
    userDataDir = mkdtempSync(path.join(os.tmpdir(), 'nimi-chainner-e2e-'));
    ioDir = path.join(userDataDir, 'io');
    backend = new ChaiNNerBackend({
      appRoot,
      userDataDir,
      rendererOrigin: 'https://chainner.invalid',
      packaged: false,
    });
    await backend.waitForReady();
  });

  afterAll(async () => {
    await backend?.stop().catch(() => undefined);
    if (userDataDir) {
      rmSync(userDataDir, { recursive: true, force: true });
    }
  });

  it('starts real Python 3.11 Sanic backend with chaiNNer_standard behind authenticated proxy', async () => {
    const info = await backend.waitForReady();
    expect(info.pythonVersion).toMatch(/^3\.11\./u);
    expect(info.nodeCount).toBeGreaterThan(80);

    const proxyAuth = backend.getProxyAuthConfig();
    expect(proxyAuth).not.toBeNull();

    // Unauthenticated proxy call fails closed (401).
    const unauth = await fetch(`${info.origin}/nodes`);
    expect(unauth.status).toBe(401);

    // Cross-origin proxy call fails closed (403).
    const crossOrigin = await fetch(`${info.origin}/nodes`, {
      headers: {
        [proxyAuth!.headerName]: proxyAuth!.token,
        origin: 'https://evil.example',
      },
    });
    expect(crossOrigin.status).toBe(403);

    // Authorized proxy returns live chaiNNer_standard schemas.
    const nodesRes = await fetch(`${info.origin}/nodes`, {
      headers: {
        [proxyAuth!.headerName]: proxyAuth!.token,
        origin: 'https://chainner.invalid',
      },
    });
    expect(nodesRes.status).toBe(200);
    const body = (await nodesRes.json()) as { nodes: { schemaId: string }[] };
    const ids = new Set(body.nodes.map((n) => n.schemaId));
    expect(ids.has('chainner:image:load')).toBe(true);
    expect(ids.has('chainner:image:resize')).toBe(true);
    expect(ids.has('chainner:image:gaussian_blur')).toBe(true);
    expect(ids.has('chainner:image:save')).toBe(true);
  });

  it('saves/reopens genuine upstream .chn file and executes real PNG load -> 2x resize -> blur -> save via Python/OpenCV', async () => {
    const inputPngPath = path.join(userDataDir, 'input-32x32.png');
    createTestPng(inputPngPath, 32, 32);

    const saveData: ChnSaveData = {
      nodes: [
        {
          id: 'node-load',
          type: 'regularNode',
          position: { x: 0, y: 100 },
          data: {
            id: 'node-load',
            schemaId: 'chainner:image:load',
            inputData: { 0: inputPngPath },
          },
        },
        {
          id: 'node-resize',
          type: 'regularNode',
          position: { x: 320, y: 100 },
          data: {
            id: 'node-resize',
            schemaId: 'chainner:image:resize',
            inputData: { 1: 0, 2: 200 },
          },
        },
        {
          id: 'node-blur',
          type: 'regularNode',
          position: { x: 640, y: 100 },
          data: {
            id: 'node-blur',
            schemaId: 'chainner:image:gaussian_blur',
            inputData: { 1: 2.0, 2: 2.0 },
          },
        },
        {
          id: 'node-save',
          type: 'regularNode',
          position: { x: 960, y: 100 },
          data: {
            id: 'node-save',
            schemaId: 'chainner:image:save',
            inputData: {
              1: ioDir,
              2: null,
              3: 'processed-64x64',
              4: 'png',
            },
          },
        },
      ],
      edges: [
        {
          id: 'edge-1',
          source: 'node-load',
          sourceHandle: 'node-load-0',
          target: 'node-resize',
          targetHandle: 'node-resize-0',
          type: 'main',
          data: {},
        },
        {
          id: 'edge-2',
          source: 'node-resize',
          sourceHandle: 'node-resize-0',
          target: 'node-blur',
          targetHandle: 'node-blur-0',
          type: 'main',
          data: {},
        },
        {
          id: 'edge-3',
          source: 'node-blur',
          sourceHandle: 'node-blur-0',
          target: 'node-save',
          targetHandle: 'node-save-0',
          type: 'main',
          data: {},
        },
      ],
      viewport: { x: 0, y: 0, zoom: 1 },
    };

    const stubIntegration = {
      registerProvider: async () => ({
        targetRef: 'local-test',
        integrationId: 'io.github.nimiplatform.chainner.chains.v1',
        displayName: 'chaiNNer',
        accountLabel: 'local',
        kind: 1,
        available: true,
        operations: [],
        permittedOperations: [],
      }),
      pollProvider: async () => ({ calls: [], canceledCallIds: [] }),
      completeProvider: async () => undefined,
      unregisterProvider: async () => undefined,
    } as unknown as ConstructorParameters<typeof ChaiNNerChainsCompanion>[0];
    const companion = new ChaiNNerChainsCompanion(stubIntegration, backend);

    // Save native .chn via companion & reopen via both companion and upstream SaveFile.parse.
    const saved = await companion.executeOperation(
      'chains.save',
      JSON.stringify({ path: 'upscale-blur-demo.chn', saveData }),
      new AbortController().signal,
    );
    expect(saved.path).toBe('upscale-blur-demo.chn');

    const listed = await companion.executeOperation('chains.list', '{}', new AbortController().signal);
    expect(Number(listed.count)).toBe(1);

    const reopened = await backend.readSavedChain('upscale-blur-demo.chn');
    expect(reopened.saveData.tamperedWith).toBe(false);
    expect(reopened.saveData.nodes).toHaveLength(4);
    expect(reopened.saveData.edges).toHaveLength(3);

    // Cross-check exact upstream SaveFile.parse compatibility (MD5 checksum + migrations).
    const rawChnText = readFileSync(reopened.fullPath, 'utf8');
    const upstreamParsed = SaveFile.parse(rawChnText);
    expect(upstreamParsed.tamperedWith).toBe(false);
    expect(upstreamParsed.nodes).toHaveLength(4);
    expect(upstreamParsed.edges).toHaveLength(3);

    // Execute the reopened .chn chain on the REAL Python Sanic + OpenCV backend.
    const runResult = await backend.runSaveData(reopened.saveData);
    expect(runResult.type).toBe('success');

    const outputPngPath = path.join(ioDir, 'processed-64x64.png');
    expect(existsSync(outputPngPath)).toBe(true);
    const decoded = PNG.sync.read(readFileSync(outputPngPath));
    expect(decoded.width).toBe(64);
    expect(decoded.height).toBe(64);

    // Verify genuine Gaussian blur gradient across the vertical boundary (x=31..33).
    const leftRed = decoded.data[(32 * 64 + 4) * 4];
    const midRed = decoded.data[(32 * 64 + 32) * 4];
    const rightRed = decoded.data[(32 * 64 + 60) * 4];
    expect(leftRed).toBeGreaterThan(220);
    expect(rightRed).toBeLessThan(35);
    expect(midRed).toBeGreaterThan(35);
    expect(midRed).toBeLessThan(220);
  });
});
