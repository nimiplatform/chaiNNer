import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import type {
  ChaiNNerReadyInfo,
  ChaiNNerRunResult,
  SavedChainSummary,
} from './backend.js';
import type {
  BackendNodeSchemaLike,
  ChnSaveData,
  ParsedChnSaveData,
} from './chn-file.js';

export type ChaiNNerIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export interface ChaiNNerCompanionBackend {
  waitForReady(): Promise<ChaiNNerReadyInfo>;
  getNodes(signal?: AbortSignal): Promise<BackendNodeSchemaLike[]>;
  listSavedChains(): SavedChainSummary[];
  readSavedChain(relativePath: string): Promise<{
    readonly relativePath: string;
    readonly fullPath: string;
    readonly saveData: ParsedChnSaveData;
  }>;
  saveChain(relativePath: string, saveData: ChnSaveData): Promise<{
    readonly relativePath: string;
    readonly fullPath: string;
  }>;
  runSaveData(saveData: ChnSaveData, signal?: AbortSignal): Promise<ChaiNNerRunResult>;
}

export const CHAINNER_CHAINS_INTEGRATION_ID = 'io.github.nimiplatform.chainner.chains.v1';

export const CHAINNER_CHAINS_OPERATIONS = [
  {
    name: 'backend.status',
    description: 'Inspect the local chaiNNer Python Sanic backend version, loaded node count, and saved .chn chains summary',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: 'chains.list',
    description: 'List saved native chaiNNer .chn node-graph chain files in the local chains directory',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: 'chains.read',
    description: 'Read and parse a saved native chaiNNer .chn chain file from the local chains directory',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 180 },
      },
      required: ['path'],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
  {
    name: 'chains.save',
    description: 'Save a validated chaiNNer node graph as a native .chn file in the local chains directory',
    effect: 'write' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, maxLength: 180 },
        saveData: { type: 'object' },
      },
      required: ['path', 'saveData'],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

type ChainsOperationName = (typeof CHAINNER_CHAINS_OPERATIONS)[number]['name'];
const OPERATION_NAMES = new Set<string>(CHAINNER_CHAINS_OPERATIONS.map((op) => op.name));

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('CHAINNER_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('CHAINNER_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) throw new Error('CHAINNER_INVALID_INPUT');
  }
}

function extractErrorCode(error: unknown): string {
  if (error instanceof Error) {
    const match = error.message.match(/^(CHAINNER_[A-Z0-9_]+)/u);
    if (match?.[1]) return match[1];
  }
  return 'CHAINNER_REQUEST_FAILED';
}

export class ChaiNNerChainsCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: ChaiNNerIntegrationClient,
    private readonly backend: ChaiNNerCompanionBackend,
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: CHAINNER_CHAINS_INTEGRATION_ID,
      displayName: 'chaiNNer image processing chains on this PC',
      operations: [...CHAINNER_CHAINS_OPERATIONS],
      skill: 'Inspect the local chaiNNer Python/OpenCV image processing backend and list, read, or save native .chn node-graph chains. Home authorizes read and write operations individually.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) break;
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  async executeOperation(
    operation: ChainsOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const input = parseJsonObjectInput(rawInputJson);
    signal.throwIfAborted();

    switch (operation) {
      case 'backend.status': {
        assertOnlyAllowedKeys(input, []);
        const info = await this.backend.waitForReady();
        const chains = this.backend.listSavedChains();
        return {
          python_version: info.pythonVersion,
          node_count: info.nodeCount,
          chain_count: chains.length,
        };
      }

      case 'chains.list': {
        assertOnlyAllowedKeys(input, []);
        const chains = this.backend.listSavedChains();
        return {
          count: chains.length,
          chains: chains.map((c) => ({
            name: c.name,
            path: c.relativePath,
            size_bytes: c.sizeBytes,
            updated_at: c.updatedAt,
          })),
        };
      }

      case 'chains.read': {
        assertOnlyAllowedKeys(input, ['path']);
        if (typeof input.path !== 'string' || !input.path.trim()) {
          throw new Error('CHAINNER_INVALID_PATH');
        }
        const read = await this.backend.readSavedChain(input.path);
        return {
          path: read.relativePath,
          tampered_with: read.saveData.tamperedWith,
          node_count: read.saveData.nodes.length,
          edge_count: read.saveData.edges.length,
          save_data: read.saveData,
        };
      }

      case 'chains.save': {
        assertOnlyAllowedKeys(input, ['path', 'saveData']);
        if (typeof input.path !== 'string' || !input.path.trim()) {
          throw new Error('CHAINNER_INVALID_PATH');
        }
        if (!input.saveData || typeof input.saveData !== 'object' || Array.isArray(input.saveData)) {
          throw new Error('CHAINNER_INVALID_INPUT');
        }
        const candidate = input.saveData as Partial<ChnSaveData>;
        if (!Array.isArray(candidate.nodes) || !Array.isArray(candidate.edges)) {
          throw new Error('CHAINNER_INVALID_INPUT');
        }
        const saved = await this.backend.saveChain(input.path, {
          nodes: candidate.nodes,
          edges: candidate.edges,
          viewport: candidate.viewport ?? { x: 0, y: 0, zoom: 1 },
        });
        return { path: saved.relativePath };
      }
    }
  }

  private async dispatch(call: NimiIntegrationProviderCall, signal: AbortSignal): Promise<Record<string, unknown>> {
    if (call.targetRef !== this.target || !call.consumerRef || !OPERATION_NAMES.has(call.operation)) {
      throw new Error('CHAINNER_OPERATION_UNAVAILABLE');
    }
    return this.executeOperation(call.operation as ChainsOperationName, call.inputJson, signal);
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        errorCode = extractErrorCode(error);
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) return;
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
