import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import { topologicalSortNodes } from '../core/pipeline';
import { loadWorkspace } from '../core/storage';
import type { ChainEdge, ChainNode, ChainWorkspace } from '../core/types';
import { guardNimiIntegrationRuntime, type RequireRuntimeFn } from './runtime';

export const CHAINNER_INTEGRATION_ID = 'io.github.nimiplatform.chainner.chains.v1';
export const CHAINNER_INTEGRATION_DISPLAY_NAME = 'chaiNNer · Image Processing Chains';
export const CHAINNER_OP_LIST = 'chains.list';
export const CHAINNER_OP_GET_GRAPH = 'chains.get_graph';

export interface ChainsListInput {
  readonly query?: string;
  readonly limit?: number;
}

export interface ChainSummaryItem {
  readonly chainId: string;
  readonly name: string;
  readonly description: string;
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly nodeTypes: readonly string[];
  readonly updatedAt: string;
}

export interface ChainsListOutput {
  readonly asOf: string;
  readonly totalChains: number;
  readonly activeChainId: string;
  readonly chains: readonly ChainSummaryItem[];
}

export interface ChainsGetGraphInput {
  readonly chainId?: string;
}

export interface ChainsGetGraphOutput {
  readonly asOf: string;
  readonly found: boolean;
  readonly chainId: string;
  readonly name: string | null;
  readonly description: string | null;
  readonly isAcyclic: boolean;
  readonly executionOrder: readonly string[];
  readonly nodes: readonly ChainNode[];
  readonly edges: readonly ChainEdge[];
}

const CHAINS_LIST_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    query: { type: 'string', maxLength: 120 },
    limit: { type: 'integer', minimum: 1, maximum: 50 },
  },
});

const CHAINS_LIST_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    asOf: { type: 'string' },
    totalChains: { type: 'integer' },
    activeChainId: { type: 'string' },
    chains: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          chainId: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          nodeCount: { type: 'integer' },
          edgeCount: { type: 'integer' },
          nodeTypes: { type: 'array', items: { type: 'string' } },
          updatedAt: { type: 'string' },
        },
        required: [
          'chainId',
          'name',
          'description',
          'nodeCount',
          'edgeCount',
          'nodeTypes',
          'updatedAt',
        ],
      },
    },
  },
  required: ['asOf', 'totalChains', 'activeChainId', 'chains'],
});

const CHAINS_GET_GRAPH_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    chainId: { type: 'string', minLength: 1, maxLength: 96 },
  },
});

const CHAINS_GET_GRAPH_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    asOf: { type: 'string' },
    found: { type: 'boolean' },
    chainId: { type: 'string' },
    name: { type: ['string', 'null'] },
    description: { type: ['string', 'null'] },
    isAcyclic: { type: 'boolean' },
    executionOrder: { type: 'array', items: { type: 'string' } },
    nodes: { type: 'array' },
    edges: { type: 'array' },
  },
  required: [
    'asOf',
    'found',
    'chainId',
    'name',
    'description',
    'isAcyclic',
    'executionOrder',
    'nodes',
    'edges',
  ],
});

export const CHAINNER_INTEGRATION_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: CHAINNER_OP_LIST,
      displayName: 'List saved image-processing chains',
      description:
        'List saved local chaiNNer node-graph chains with node counts, edge counts, and operation types.',
      inputSchemaJson: CHAINS_LIST_INPUT_SCHEMA,
      outputSchemaJson: CHAINS_LIST_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: CHAINNER_OP_GET_GRAPH,
      displayName: 'Get chain node graph',
      description:
        'Inspect the complete DAG nodes, parameters, edges, and Kahn topological execution order of a saved chaiNNer chain.',
      inputSchemaJson: CHAINS_GET_GRAPH_INPUT_SCHEMA,
      outputSchemaJson: CHAINS_GET_GRAPH_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export function selectChainsListSnapshot(
  workspace: ChainWorkspace,
  input: ChainsListInput = {},
  nowIso: string = new Date().toISOString(),
): ChainsListOutput {
  const query = input.query?.trim().toLowerCase() ?? '';
  const limit = Math.min(50, Math.max(1, Math.round(input.limit ?? 25)));

  const filtered = workspace.chains
    .filter((chain) => {
      if (!query) return true;
      const haystack = `${chain.name} ${chain.id} ${chain.description} ${chain.nodes
        .map((n) => n.type)
        .join(' ')}`.toLowerCase();
      return haystack.includes(query);
    })
    .slice(0, limit);

  return {
    asOf: nowIso,
    totalChains: filtered.length,
    activeChainId: workspace.activeChainId,
    chains: filtered.map((chain) => ({
      chainId: chain.id,
      name: chain.name,
      description: chain.description,
      nodeCount: chain.nodes.length,
      edgeCount: chain.edges.length,
      nodeTypes: [...new Set(chain.nodes.map((n) => n.type))],
      updatedAt: chain.updatedAt,
    })),
  };
}

export function selectChainGraphSnapshot(
  workspace: ChainWorkspace,
  input: ChainsGetGraphInput = {},
  nowIso: string = new Date().toISOString(),
): ChainsGetGraphOutput {
  const targetId = input.chainId?.trim() || workspace.activeChainId;
  const chain = workspace.chains.find(
    (c) => c.id === targetId || c.name.toLowerCase() === targetId.toLowerCase(),
  );

  if (!chain) {
    return {
      asOf: nowIso,
      found: false,
      chainId: targetId,
      name: null,
      description: null,
      isAcyclic: false,
      executionOrder: [],
      nodes: [],
      edges: [],
    };
  }

  const sortResult = topologicalSortNodes(chain.nodes, chain.edges);
  return {
    asOf: nowIso,
    found: true,
    chainId: chain.id,
    name: chain.name,
    description: chain.description,
    isAcyclic: sortResult.ok,
    executionOrder: sortResult.ok ? sortResult.order : [],
    nodes: chain.nodes,
    edges: chain.edges,
  };
}

export function dispatchChainnerOperation(
  readWorkspace: () => ChainWorkspace,
  operation: string,
  inputJson: string,
  nowIso: string = new Date().toISOString(),
): unknown {
  const parsed = inputJson ? (JSON.parse(inputJson) as unknown) : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('CHAINNER_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === CHAINNER_OP_LIST) {
    return selectChainsListSnapshot(
      readWorkspace(),
      {
        query: typeof obj.query === 'string' ? obj.query : undefined,
        limit: typeof obj.limit === 'number' && Number.isFinite(obj.limit) ? obj.limit : undefined,
      },
      nowIso,
    );
  }

  if (operation === CHAINNER_OP_GET_GRAPH) {
    return selectChainGraphSnapshot(
      readWorkspace(),
      {
        chainId: typeof obj.chainId === 'string' ? obj.chainId : undefined,
      },
      nowIso,
    );
  }

  throw new Error('CHAINNER_UNSUPPORTED_OPERATION');
}

/**
 * Resolves the integration provider directly from `scope.client.integration`
 * without importing runtime code from `@nimiplatform/sdk`.
 */
export function resolveIntegrationProviderFromScope(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * On-demand integration runtime check omitting `action` in `requireNimiRuntime`.
 */
export async function resolveIntegrationProviderOnDemand(
  options: {
    readonly silent?: boolean;
    readonly requireRuntimeFn?: RequireRuntimeFn;
  } = {},
): Promise<NimiAppIntegrationProvider | null> {
  const result = options.requireRuntimeFn
    ? await options.requireRuntimeFn({
        feature: 'chaiNNer Chains Provider',
        silent: options.silent ?? true,
      })
    : await guardNimiIntegrationRuntime({
        feature: 'chaiNNer Chains Provider',
        silent: options.silent ?? true,
      });
  if (!result.ok) return null;
  return resolveIntegrationProviderFromScope(result.scope);
}

export async function serveChainnerScope(
  provider: NimiAppIntegrationProvider,
  readWorkspace: () => ChainWorkspace,
  signal: AbortSignal,
  options: { readonly nowIso?: () => string } = {},
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: CHAINNER_INTEGRATION_ID,
    displayName: CHAINNER_INTEGRATION_DISPLAY_NAME,
    skill:
      'List local chaiNNer node-graph image processing chains and inspect their DAG nodes, parameters, and edges.',
    operations: [...CHAINNER_INTEGRATION_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('CHAINNER_TARGET_MISMATCH');
          }
          const payload = dispatchChainnerOperation(
            readWorkspace,
            call.operation,
            call.inputJson,
            options.nowIso?.() ?? new Date().toISOString(),
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^CHAINNER_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'CHAINNER_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

/**
 * Passively attaches to `<nimi-shell>` and registers `io.github.nimiplatform.chainner.chains.v1`
 * whenever a connected Runtime scope is active. Renders zero intrusive UI and never opens Nimi Center.
 */
export function attachChainsProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly readWorkspace?: () => ChainWorkspace;
  } = {},
): () => void {
  const readWorkspace = options.readWorkspace ?? loadWorkspace;
  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveIntegrationProviderFromScope(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveChainnerScope(provider, readWorkspace, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not granted on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
