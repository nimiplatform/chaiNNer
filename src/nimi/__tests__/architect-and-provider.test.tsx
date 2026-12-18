import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiAppScope, NimiShellElement } from '@nimiplatform/app-shell';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import App from '../../App';
import { createDefaultWorkspace } from '../../core/storage';
import {
  ARCHITECT_MAX_TOKENS,
  parseArchitectChainResponse,
  SLOT_PIPELINE_ARCHITECT,
  streamGeneratePipelineChain,
} from '../architect';
import {
  CHAINNER_INTEGRATION_ID,
  CHAINNER_INTEGRATION_OPERATIONS,
  CHAINNER_OP_GET_GRAPH,
  CHAINNER_OP_LIST,
  dispatchChainnerOperation,
  resolveIntegrationProviderOnDemand,
  serveChainnerScope,
} from '../chains-provider';
import {
  getActiveNimiOperationCount,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  registerActiveNimiOperation,
  setRequireRuntimeOverride,
  startPassiveNimiLifecycleObserver,
} from '../runtime';

const VALID_ARCHITECT_JSON = JSON.stringify({
  chainName: 'Faded Photo 4-Node Restore',
  explanation:
    'Denoises scan speckles, boosts contrast and warmth, sharp-upscales 2x, and outputs a split preview.',
  nodes: [
    {
      id: 'n1',
      type: 'load_image',
      label: 'Load Vintage Scan',
      params: { source: 'vintage_photo' },
    },
    {
      id: 'n2',
      type: 'denoise',
      label: 'Median Denoise',
      params: { method: 'median', strength: 70, radius: 1 },
    },
    {
      id: 'n3',
      type: 'color_levels',
      label: 'Warm Contrast Lift',
      params: { brightness: 6, contrast: 32, saturation: 20, gamma: 0.96, warmth: 14 },
    },
    {
      id: 'n4',
      type: 'upscale_2x',
      label: '2× Sharp Upscale',
      params: { mode: 'sharp', sharpness: 55 },
    },
    {
      id: 'n5',
      type: 'preview_output',
      label: 'Live Preview',
      params: { viewMode: 'split', splitPercent: 50 },
    },
  ],
  edges: [
    { source: 'n1', sourcePort: 'image', target: 'n2', targetPort: 'image' },
    { source: 'n2', sourcePort: 'image', target: 'n3', targetPort: 'image' },
    { source: 'n3', sourcePort: 'image', target: 'n4', targetPort: 'image' },
    { source: 'n4', sourcePort: 'image', target: 'n5', targetPort: 'image' },
  ],
});

describe('AI Pipeline Architect JSON Parser & Streaming', () => {
  it('parses fenced structured chain JSON, validates DAG acyclicity, and rejects cycles', () => {
    const fenced = `Here is your pipeline:\n\`\`\`json\n${VALID_ARCHITECT_JSON}\n\`\`\``;
    const parsed = parseArchitectChainResponse(fenced);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.spec.chainName).toBe('Faded Photo 4-Node Restore');
      expect(parsed.spec.nodes).toHaveLength(5);
      expect(parsed.spec.edges).toHaveLength(4);
      expect(parsed.spec.executionOrder).toEqual(['n1', 'n2', 'n3', 'n4', 'n5']);
    }

    // Rejects cyclic AI output
    const cyclic = parseArchitectChainResponse(
      JSON.stringify({
        chainName: 'Cyclic Bad Graph',
        explanation: 'Invalid loop',
        nodes: [
          { id: 'n1', type: 'load_image' },
          { id: 'n2', type: 'denoise' },
          { id: 'n3', type: 'unsharp_mask' },
        ],
        edges: [
          { source: 'n1', target: 'n2' },
          { source: 'n2', target: 'n3' },
          { source: 'n3', target: 'n2' },
        ],
      }),
    );
    expect(cyclic.ok).toBe(false);
    if (!cyclic.ok) {
      expect(cyclic.error).toMatch(/cycle/i);
    }

    expect(parseArchitectChainResponse('not json').ok).toBe(false);
  });

  it('calls requireNimiRuntime with pipeline_architect slot and streams with maxTokens 2048', async () => {
    const blocked = await streamGeneratePipelineChain({
      prompt: 'Restore faded scan',
      requireRuntimeFn: async (opts) => {
        expect(opts?.feature).toBe('AI Pipeline Architect');
        expect(opts?.slotId).toBe(SLOT_PIPELINE_ARCHITECT);
        return {
          ok: false,
          reason: 'disconnected',
          reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
          prompted: true,
        };
      },
    });
    expect(blocked.status).toBe('connection-required');

    const controller = new AbortController();
    let capturedMaxTokens: number | undefined;
    let capturedSlotId: string | undefined;

    const mockScope = {
      signal: controller.signal,
      client: {
        ai: {
          text: {
            streamTurn: async (req: {
              selection?: { slotId?: string };
              maxTokens?: number;
            }) => {
              capturedSlotId = req.selection?.slotId;
              capturedMaxTokens = req.maxTokens;
              return {
                cancel: async () => undefined,
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', text: VALID_ARCHITECT_JSON.slice(0, 120) };
                  yield { type: 'delta', text: VALID_ARCHITECT_JSON.slice(120) };
                  yield { type: 'completed' };
                },
              };
            },
          },
        },
      },
    } as unknown as NimiAppScope;

    const completed = await streamGeneratePipelineChain({
      prompt: 'Build a 4-node restoration pipeline',
      requireRuntimeFn: async () => ({ ok: true, scope: mockScope }),
    });

    expect(capturedSlotId).toBe(SLOT_PIPELINE_ARCHITECT);
    expect(capturedMaxTokens).toBe(ARCHITECT_MAX_TOKENS);
    expect(ARCHITECT_MAX_TOKENS).toBe(2048);
    expect(completed.status).toBe('completed');
    if (completed.status === 'completed') {
      expect(completed.spec.chainName).toBe('Faded Photo 4-Node Restore');
    }
  });
});

describe('chaiNNer Cross-App Integration Provider (io.github.nimiplatform.chainner.chains.v1)', () => {
  it('declares chains.list and chains.get_graph with retryPolicy none and supportsCancel false', () => {
    expect(CHAINNER_INTEGRATION_ID).toBe('io.github.nimiplatform.chainner.chains.v1');
    expect(CHAINNER_INTEGRATION_OPERATIONS).toHaveLength(2);
    expect(CHAINNER_INTEGRATION_OPERATIONS.map((o) => o.name)).toEqual([
      CHAINNER_OP_LIST,
      CHAINNER_OP_GET_GRAPH,
    ]);
    for (const op of CHAINNER_INTEGRATION_OPERATIONS) {
      expect(op.effect).toBe('read');
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
    }
  });

  it('dispatches chains.list and chains.get_graph accurately', () => {
    const workspace = createDefaultWorkspace();

    const listed = dispatchChainnerOperation(
      () => workspace,
      CHAINNER_OP_LIST,
      JSON.stringify({ query: 'pixel', limit: 10 }),
      '2026-06-01T00:00:00.000Z',
    ) as { totalChains: number; chains: { chainId: string; nodeCount: number }[] };
    expect(listed.totalChains).toBe(1);
    expect(listed.chains[0].chainId).toBe('preset_pixel_upscale');
    expect(listed.chains[0].nodeCount).toBe(4);

    const graph = dispatchChainnerOperation(
      () => workspace,
      CHAINNER_OP_GET_GRAPH,
      JSON.stringify({ chainId: 'preset_photo_restore' }),
      '2026-06-01T00:00:00.000Z',
    ) as {
      found: boolean;
      isAcyclic: boolean;
      executionOrder: string[];
      nodes: unknown[];
      edges: unknown[];
    };
    expect(graph.found).toBe(true);
    expect(graph.isAcyclic).toBe(true);
    expect(graph.nodes).toHaveLength(6);
    expect(graph.edges).toHaveLength(5);
    expect(graph.executionOrder[0]).toBe('n_load_vintage');

    const missing = dispatchChainnerOperation(
      () => workspace,
      CHAINNER_OP_GET_GRAPH,
      JSON.stringify({ chainId: 'does_not_exist' }),
    ) as { found: boolean };
    expect(missing.found).toBe(false);
  });

  it('omits action in requireNimiRuntime for integration and serves register/poll/complete/unregister', async () => {
    let capturedOpts: Record<string, unknown> | undefined;
    const abortController = new AbortController();
    const completedCalls: { callId: string; resultJson: string; errorCode: string }[] = [];
    const unregisteredRefs: string[] = [];
    let pollCount = 0;

    const mockProvider: NimiAppIntegrationProvider = {
      registerProvider: async () => ({
        targetRef: 'target-chainner-1',
        integrationId: CHAINNER_INTEGRATION_ID,
      }),
      pollProvider: async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'c1',
                targetRef: 'target-chainner-1',
                operation: CHAINNER_OP_LIST,
                inputJson: '{}',
              },
              {
                callId: 'c2',
                targetRef: 'target-chainner-1',
                operation: 'chains.invalid_op',
                inputJson: '{}',
              },
            ],
          };
        }
        abortController.abort();
        return { calls: [] };
      },
      completeProvider: async (req: {
        callId: string;
        resultJson?: string;
        errorCode?: string;
      }) => {
        completedCalls.push({
          callId: req.callId,
          resultJson: req.resultJson ?? '',
          errorCode: req.errorCode ?? '',
        });
      },
      unregisterProvider: async (req: { targetRef: string }) => {
        unregisteredRefs.push(req.targetRef);
      },
    } as unknown as NimiAppIntegrationProvider;

    const resolved = await resolveIntegrationProviderOnDemand({
      requireRuntimeFn: async (opts) => {
        capturedOpts = opts as Record<string, unknown>;
        return {
          ok: true,
          scope: {
            signal: abortController.signal,
            client: { integration: mockProvider },
          } as unknown as NimiAppScope,
        };
      },
    });

    expect(resolved).toBe(mockProvider);
    expect(capturedOpts).toBeDefined();
    expect('action' in (capturedOpts ?? {})).toBe(false);

    await serveChainnerScope(
      mockProvider,
      () => createDefaultWorkspace(),
      abortController.signal,
    );

    expect(completedCalls).toHaveLength(2);
    expect(completedCalls[0].errorCode).toBe('');
    expect(JSON.parse(completedCalls[0].resultJson).totalChains).toBe(3);
    expect(completedCalls[1].errorCode).toBe('CHAINNER_UNSUPPORTED_OPERATION');
    expect(unregisteredRefs).toEqual(['target-chainner-1']);
  });
});

describe('chaiNNer Studio UI, Apply-Chain Flow & Transient Disconnect Retention', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setRequireRuntimeOverride(null);
    document.querySelectorAll('nimi-shell').forEach((el) => el.remove());
  });

  it('mounts required testids, isolates nimi-model-pill to AI drawer, and retains chains on transient disconnect', () => {
    const shell = document.createElement('nimi-shell') as unknown as NimiShellElement;
    document.body.appendChild(shell);

    const cancelSpy = vi.fn();
    registerActiveNimiOperation(cancelSpy);
    expect(getActiveNimiOperationCount()).toBe(1);

    const onTransient = vi.fn();
    const stopObserver = startPassiveNimiLifecycleObserver({
      onTransientDisconnect: onTransient,
    });

    render(<App />);

    // Required studio testids visible on immediate local-first load (zero login wall)
    expect(screen.getByTestId('chn-graph-svg')).toBeInTheDocument();
    expect(screen.getByTestId('chn-preview-canvas')).toBeInTheDocument();
    expect(screen.getByTestId('chn-chain-count')).toHaveTextContent('3 chains');
    expect(screen.getByTestId('chn-open-ai-btn')).toBeInTheDocument();

    // Model pill MUST NOT appear outside the on-demand AI Architect drawer
    expect(document.querySelector('nimi-model-pill')).toBeNull();

    // Add a custom chain locally before simulating transient disconnect
    fireEvent.click(screen.getByRole('button', { name: /^new$/i }));
    expect(screen.getByTestId('chn-chain-count')).toHaveTextContent('4 chains');

    // Dispatch transient disconnect: nimi:scope-change({ scope: null, retained: true })
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );

    // Active AI calls cancel cleanly, while ALL local chains & nodes stay intact
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(onTransient).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('chn-chain-count')).toHaveTextContent('4 chains');
    expect(screen.getByTestId('chn-graph-svg')).toBeInTheDocument();

    // Open AI Architect drawer -> mounts nimi-model-pill with slot-id="pipeline_architect"
    fireEvent.click(screen.getByTestId('chn-open-ai-btn'));
    expect(screen.getByTestId('chn-ai-drawer')).toBeInTheDocument();
    const pill = document.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe(SLOT_PIPELINE_ARCHITECT);

    // Empty submit shows chn-ai-error; sample button populates chn-ai-input
    fireEvent.click(screen.getByTestId('chn-ai-generate-btn'));
    expect(screen.getByTestId('chn-ai-error')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('chn-ai-sample-btn'));
    expect((screen.getByTestId('chn-ai-input') as HTMLTextAreaElement).value).toContain(
      '4-node restoration pipeline',
    );

    stopObserver();
  });

  it('generates a validated chain via AI Architect and applies & runs it live on canvas, incrementing chn-chain-count', async () => {
    const controller = new AbortController();
    setRequireRuntimeOverride(async () => ({
      ok: true,
      scope: {
        signal: controller.signal,
        client: {
          ai: {
            text: {
              streamTurn: async () => ({
                cancel: async () => undefined,
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', text: VALID_ARCHITECT_JSON };
                  yield { type: 'completed' };
                },
              }),
            },
          },
        },
      } as unknown as NimiAppScope,
    }));

    render(<App />);
    expect(screen.getByTestId('chn-chain-count')).toHaveTextContent('3 chains');

    fireEvent.click(screen.getByTestId('chn-open-ai-btn'));
    fireEvent.click(screen.getByTestId('chn-ai-sample-btn'));
    fireEvent.click(screen.getByTestId('chn-ai-generate-btn'));

    const applyBtn = await screen.findByTestId('chn-ai-apply-btn');
    fireEvent.click(applyBtn);

    expect(screen.getByTestId('chn-chain-count')).toHaveTextContent('4 chains');
    expect(screen.getByText(/Loaded "Faded Photo 4-Node Restore"/i)).toBeInTheDocument();
    const previewCanvas = screen.getByTestId('chn-preview-canvas') as HTMLCanvasElement;
    expect(previewCanvas.width).toBe(320);
    expect(previewCanvas.height).toBe(240);
  });
});
