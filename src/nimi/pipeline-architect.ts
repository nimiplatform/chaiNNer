import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
} from '@nimiplatform/app-shell';
import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk';

export const PIPELINE_ARCHITECT_SLOT_ID = 'pipeline_architect';

export interface BackendNodeSchemaSummary {
  readonly schemaId: string;
  readonly kind: string;
  readonly inputs: readonly { readonly id: number; readonly def?: unknown }[];
  readonly outputs: readonly { readonly id: number }[];
}

export interface GeneratedChnSaveData {
  readonly nodes: {
    readonly id: string;
    readonly type: string;
    readonly position: { readonly x: number; readonly y: number };
    readonly data: {
      readonly id: string;
      readonly schemaId: string;
      readonly inputData: Record<number, unknown>;
    };
  }[];
  readonly edges: {
    readonly id: string;
    readonly source: string;
    readonly sourceHandle: string;
    readonly target: string;
    readonly targetHandle: string;
    readonly type: string;
    readonly data: Record<string, unknown>;
  }[];
  readonly viewport: { readonly x: number; readonly y: number; readonly zoom: number };
}

export type ArchitectRunResult =
  | { readonly status: 'completed'; readonly text: string }
  | { readonly status: 'canceled'; readonly text: string }
  | { readonly status: 'connection-required'; readonly blocked: NimiRequireRuntimeBlockedResult }
  | { readonly status: 'failed'; readonly message: string; readonly text: string };

function isAcyclic(
  nodes: readonly { readonly id: string }[],
  edges: readonly { readonly source: string; readonly target: string }[],
): boolean {
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const node of nodes) {
    adjacency.set(node.id, []);
    inDegree.set(node.id, 0);
  }
  for (const edge of edges) {
    if (!adjacency.has(edge.source) || !inDegree.has(edge.target)) return false;
    adjacency.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  let visited = 0;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    visited += 1;
    for (const next of adjacency.get(cur) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  return visited === nodes.length;
}

/**
 * Extracts and validates a native chaiNNer SaveData DAG from fenced JSON output.
 * Validates schema IDs (when known schemas are supplied) and enforces strict acyclicity.
 */
export function extractValidatedChnSaveData(
  text: string,
  validSchemaIds?: ReadonlySet<string>,
): GeneratedChnSaveData | null {
  const fencedMatches = Array.from(text.matchAll(/```(?:json)?\s*\r?\n([\s\S]*?)```/giu));
  for (const match of fencedMatches) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as {
        content?: { nodes?: unknown[]; edges?: unknown[]; viewport?: unknown };
        nodes?: unknown[];
        edges?: unknown[];
        viewport?: unknown;
      };
      const container = parsed.content && Array.isArray(parsed.content.nodes) ? parsed.content : parsed;
      if (!Array.isArray(container.nodes) || container.nodes.length === 0) continue;

      const nodes: GeneratedChnSaveData['nodes'] = [];
      const nodeIds = new Set<string>();
      for (let idx = 0; idx < container.nodes.length; idx++) {
        const item = container.nodes[idx] as Record<string, unknown>;
        const data = item?.data && typeof item.data === 'object' ? (item.data as Record<string, unknown>) : null;
        const id = typeof item?.id === 'string' && item.id.trim() ? item.id.trim() : `node-${idx + 1}`;
        const schemaId = typeof data?.schemaId === 'string' ? data.schemaId.trim() : '';
        if (!schemaId || nodeIds.has(id)) return null;
        if (validSchemaIds && validSchemaIds.size > 0 && !validSchemaIds.has(schemaId)) return null;
        nodeIds.add(id);

        const pos = item?.position && typeof item.position === 'object'
          ? (item.position as { x?: unknown; y?: unknown })
          : undefined;
        const x = typeof pos?.x === 'number' && Number.isFinite(pos.x) ? pos.x : idx * 340;
        const y = typeof pos?.y === 'number' && Number.isFinite(pos.y) ? pos.y : 120;
        const inputData = data?.inputData && typeof data.inputData === 'object' && !Array.isArray(data.inputData)
          ? (data.inputData as Record<number, unknown>)
          : {};

        nodes.push({
          id,
          type: typeof item.type === 'string' ? item.type : 'regularNode',
          position: { x, y },
          data: { id, schemaId, inputData },
        });
      }

      const rawEdges = Array.isArray(container.edges) ? container.edges : [];
      const edges: GeneratedChnSaveData['edges'] = [];
      for (let idx = 0; idx < rawEdges.length; idx++) {
        const edge = rawEdges[idx] as Record<string, unknown>;
        const source = typeof edge?.source === 'string' ? edge.source : '';
        const target = typeof edge?.target === 'string' ? edge.target : '';
        if (!nodeIds.has(source) || !nodeIds.has(target)) return null;
        const sourceHandle = typeof edge.sourceHandle === 'string' ? edge.sourceHandle : `${source}-0`;
        const targetHandle = typeof edge.targetHandle === 'string' ? edge.targetHandle : `${target}-0`;
        edges.push({
          id: typeof edge.id === 'string' && edge.id.trim() ? edge.id : `edge-${idx + 1}`,
          source,
          sourceHandle,
          target,
          targetHandle,
          type: 'main',
          data: {},
        });
      }

      if (!isAcyclic(nodes, edges)) continue;

      return {
        nodes,
        edges,
        viewport: { x: 40, y: 40, zoom: 0.9 },
      };
    } catch {
      // Try next block.
    }
  }
  return null;
}

export function buildPipelineArchitectMessages(
  userPrompt: string,
  schemas: readonly BackendNodeSchemaSummary[],
): NimiLocalAppTextMessage[] {
  const sampleSchemas = schemas
    .filter((s) => s.schemaId.startsWith('chainner:image:'))
    .slice(0, 60)
    .map((s) => `- ${s.schemaId} (inputs: [${s.inputs.map((i) => i.id).join(',')}], outputs: [${s.outputs.map((o) => o.id).join(',')}])`);

  const systemText = [
    'You are the chaiNNer AI Pipeline Architect embedded inside the user\'s native chaiNNer Python/OpenCV node-graph studio.',
    'Design a valid, acyclic chaiNNer node graph using ONLY real schemaIds from the live backend catalog below.',
    'Explain the pipeline concisely, then emit a single ```json code block containing:',
    '{"nodes":[{"id":"n1","type":"regularNode","position":{"x":0,"y":120},"data":{"id":"n1","schemaId":"chainner:image:load","inputData":{}}}],"edges":[{"id":"e1","source":"n1","sourceHandle":"n1-0","target":"n2","targetHandle":"n2-0","type":"main","data":{}}],"viewport":{"x":0,"y":0,"zoom":0.9}}',
    '',
    'Live Backend Image Schemas (subset):',
    ...sampleSchemas,
  ].join('\n');

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userPrompt.trim() },
  ];
}

export async function runPipelineArchitectStream(options: {
  readonly userPrompt: string;
  readonly schemas: readonly BackendNodeSchemaSummary[];
  readonly signal?: AbortSignal;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly requireRuntime?: typeof requireNimiRuntime;
}): Promise<ArchitectRunResult> {
  const requireRuntime = options.requireRuntime ?? requireNimiRuntime;
  const runtimeResult = await requireRuntime({
    feature: 'chaiNNer AI Pipeline Architect',
    action: 'ai',
    slotId: PIPELINE_ARCHITECT_SLOT_ID,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.', text: '' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = buildPipelineArchitectMessages(options.userPrompt, options.schemas);
  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: PIPELINE_ARCHITECT_SLOT_ID },
    messages,
    temperature: 0.2,
    maxTokens: 2048,
  });

  let accumulated = '';
  let canceled = false;
  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'AI generation failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
    return canceled || options.signal?.aborted || scope.signal.aborted
      ? { status: 'canceled', text: accumulated }
      : { status: 'completed', text: accumulated };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'AI generation failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}
