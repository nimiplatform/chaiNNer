import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
} from '@nimiplatform/sdk/app';
import { autoLayoutNodes, topologicalSortNodes } from '../core/pipeline';
import {
  createEdgeId,
  createNodeId,
  isValidNodeType,
  NODE_DEFINITIONS,
  type ChainEdge,
  type ChainGraph,
  type ChainNode,
  type NodeParamValue,
  type NodeType,
} from '../core/types';
import {
  guardNimiRuntime,
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  type RequireRuntimeFn,
} from './runtime';

export const SLOT_PIPELINE_ARCHITECT = 'pipeline_architect';
export const ARCHITECT_MAX_TOKENS = 2048;

export const SAMPLE_ARCHITECT_PROMPT =
  'Build a 4-node restoration pipeline for a faded scanned photo: denoise, boost contrast and warmth, 2× sharpen upscale, and output preview';

export const QUICK_ARCHITECT_PROMPTS: readonly string[] = Object.freeze([
  SAMPLE_ARCHITECT_PROMPT,
  'Create a crisp pixel-art sprite upscaling chain: load pixel_sprite, 2× nearest upscale, posterize to 8 levels, and preview',
  'Design a high-ISO night street pipeline: load night_street, bilateral denoise, violet/cyan duotone LUT, unsharp mask, and PNG export',
  'Build a dual-branch film clarity chain blending a denoised vintage photo with an unsharp-masked pass using overlay composite',
]);

export interface GeneratedChainSpec {
  readonly chainName: string;
  readonly explanation: string;
  readonly nodes: readonly ChainNode[];
  readonly edges: readonly ChainEdge[];
  readonly executionOrder: readonly string[];
}

export type ParseArchitectResult =
  | { readonly ok: true; readonly spec: GeneratedChainSpec }
  | { readonly ok: false; readonly error: string };

export type StreamArchitectOutcome =
  | { readonly status: 'completed'; readonly spec: GeneratedChainSpec; readonly rawText: string }
  | { readonly status: 'connection-required' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly message: string };

const NODE_TYPE_ALIASES: Readonly<Record<string, NodeType>> = Object.freeze({
  load: 'load_image',
  input: 'load_image',
  image_load: 'load_image',
  upscale: 'upscale_2x',
  '2x_upscale': 'upscale_2x',
  bicubic_upscale: 'upscale_2x',
  sharp_upscale: 'upscale_2x',
  sharpen: 'unsharp_mask',
  unsharp: 'unsharp_mask',
  edge_enhance: 'unsharp_mask',
  bilateral_denoise: 'denoise',
  median_denoise: 'denoise',
  levels: 'color_levels',
  color_adjust: 'color_levels',
  brightness_contrast: 'color_levels',
  quantize: 'color_quantize',
  posterize: 'color_quantize',
  duotone: 'grayscale_duotone',
  grayscale: 'grayscale_duotone',
  sepia: 'grayscale_duotone',
  crop: 'crop_resize',
  resize: 'crop_resize',
  blend: 'blend_composite',
  composite: 'blend_composite',
  preview: 'preview_output',
  view_image: 'preview_output',
  output_preview: 'preview_output',
  export: 'export_output',
  save_image: 'export_output',
});

function normalizeNodeType(raw: unknown): NodeType | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (isValidNodeType(key)) return key;
  return NODE_TYPE_ALIASES[key] ?? null;
}

function extractJsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1)) as unknown;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function sanitizeNodeParams(
  raw: unknown,
  defaults: Readonly<Record<string, NodeParamValue>>,
): Record<string, NodeParamValue> {
  const out: Record<string, NodeParamValue> = { ...defaults };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Strictly parses AI Pipeline Architect JSON (`chainName`, `explanation`, `nodes[]`, `edges[]`),
 * validates every node type and edge port, verifies DAG acyclicity via Kahn's algorithm,
 * and computes clean left-to-right layout coordinates.
 */
export function parseArchitectChainResponse(
  rawText: string,
  fallbackName = 'AI Restored Pipeline',
): ParseArchitectResult {
  const parsed = extractJsonPayload(rawText);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: 'Model output did not contain a valid JSON chain object.',
    };
  }

  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.nodes) || obj.nodes.length === 0) {
    return {
      ok: false,
      error: 'Chain JSON must contain a non-empty `nodes` array.',
    };
  }

  const seenIds = new Set<string>();
  const rawNodes: ChainNode[] = [];

  for (let i = 0; i < obj.nodes.length && rawNodes.length < 16; i += 1) {
    const entry = obj.nodes[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { ok: false, error: `Node at index ${i} must be an object.` };
    }
    const rec = entry as Record<string, unknown>;
    const normalizedType = normalizeNodeType(rec.type);
    if (!normalizedType) {
      return {
        ok: false,
        error: `Unsupported node type "${String(rec.type)}" at index ${i}.`,
      };
    }

    const def = NODE_DEFINITIONS[normalizedType];
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().slice(0, 48)
        : `n${i + 1}`;
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate node id "${id}" in generated chain.` };
    }
    seenIds.add(id);

    const x = typeof rec.x === 'number' && Number.isFinite(rec.x) ? rec.x : 44 + i * 260;
    const y = typeof rec.y === 'number' && Number.isFinite(rec.y) ? rec.y : 110;

    rawNodes.push({
      id,
      type: normalizedType,
      label:
        typeof rec.label === 'string' && rec.label.trim()
          ? rec.label.trim().slice(0, 48)
          : def.shortTitle,
      x,
      y,
      params: sanitizeNodeParams(rec.params, def.defaultParams),
    });
  }

  const nodeMap = new Map(rawNodes.map((n) => [n.id, n]));
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
  const edges: ChainEdge[] = [];

  for (let i = 0; i < rawEdges.length; i += 1) {
    const entry = rawEdges[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const rec = entry as Record<string, unknown>;
    const source =
      typeof rec.source === 'string'
        ? rec.source.trim()
        : typeof rec.from === 'string'
          ? rec.from.trim()
          : '';
    const target =
      typeof rec.target === 'string'
        ? rec.target.trim()
        : typeof rec.to === 'string'
          ? rec.to.trim()
          : '';

    const srcNode = nodeMap.get(source);
    const tgtNode = nodeMap.get(target);
    if (!srcNode || !tgtNode) continue;

    const srcDef = NODE_DEFINITIONS[srcNode.type];
    const tgtDef = NODE_DEFINITIONS[tgtNode.type];
    if (srcDef.outputs.length === 0 || tgtDef.inputs.length === 0) continue;

    const reqSrcPort = typeof rec.sourcePort === 'string' ? rec.sourcePort : srcDef.outputs[0].id;
    const reqTgtPort = typeof rec.targetPort === 'string' ? rec.targetPort : tgtDef.inputs[0].id;
    const sourcePort = srcDef.outputs.some((p) => p.id === reqSrcPort)
      ? reqSrcPort
      : srcDef.outputs[0].id;
    const targetPort = tgtDef.inputs.some((p) => p.id === reqTgtPort)
      ? reqTgtPort
      : tgtDef.inputs[0].id;

    edges.push({
      id: createEdgeId(source, sourcePort, target, targetPort),
      source,
      sourcePort,
      target,
      targetPort,
    });
  }

  // Ensure every generated chain has at least one Load Image node so it runs immediately on the canvas
  let finalNodes = rawNodes;
  let finalEdges = edges;
  if (!finalNodes.some((n) => n.type === 'load_image') && finalNodes.length > 0) {
    const first = finalNodes[0];
    const loadNode: ChainNode = {
      id: 'n_load_auto',
      type: 'load_image',
      label: 'Load Image',
      x: 36,
      y: 110,
      params: { ...NODE_DEFINITIONS.load_image.defaultParams },
    };
    finalNodes = [loadNode, ...finalNodes];
    const firstDef = NODE_DEFINITIONS[first.type];
    if (firstDef.inputs.length > 0) {
      finalEdges = [
        {
          id: createEdgeId(loadNode.id, 'image', first.id, firstDef.inputs[0].id),
          source: loadNode.id,
          sourcePort: 'image',
          target: first.id,
          targetPort: firstDef.inputs[0].id,
        },
        ...finalEdges,
      ];
    }
  }

  // Strict DAG acyclicity check via Kahn's algorithm
  const sortResult = topologicalSortNodes(finalNodes, finalEdges);
  if (!sortResult.ok) {
    return {
      ok: false,
      error: `Generated graph failed DAG validation: ${sortResult.error}`,
    };
  }

  const laidOutNodes = autoLayoutNodes(finalNodes, finalEdges);
  const chainName =
    typeof obj.chainName === 'string' && obj.chainName.trim()
      ? obj.chainName.trim().slice(0, 64)
      : typeof obj.name === 'string' && obj.name.trim()
        ? obj.name.trim().slice(0, 64)
        : fallbackName;

  const explanation =
    typeof obj.explanation === 'string' && obj.explanation.trim()
      ? obj.explanation.trim().slice(0, 320)
      : 'Validated acyclic image-processing chain generated by chaiNNer AI Pipeline Architect.';

  return {
    ok: true,
    spec: {
      chainName,
      explanation,
      nodes: laidOutNodes,
      edges: finalEdges,
      executionOrder: sortResult.order,
    },
  };
}

export function materializeArchitectChain(
  spec: GeneratedChainSpec,
  nowIso: string = new Date().toISOString(),
): ChainGraph {
  return {
    id: createNodeId('chn_ai'),
    name: spec.chainName,
    description: spec.explanation,
    nodes: spec.nodes.map((n) => ({ ...n, params: { ...n.params } })),
    edges: spec.edges.map((e) => ({ ...e })),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export function buildArchitectMessages(goal: string): readonly NimiLocalAppTextMessage[] {
  return [
    {
      role: 'system',
      text:
        'You are chaiNNer AI Pipeline Architect. Design clean, acyclic (DAG) node-graph image processing pipelines.\n' +
        'Output ONLY a single valid JSON object (no markdown commentary outside JSON) with this exact schema:\n' +
        '{\n' +
        '  "chainName": "Concise Pipeline Name",\n' +
        '  "explanation": "1-2 sentences describing the restoration/processing strategy.",\n' +
        '  "nodes": [\n' +
        '    { "id": "n1", "type": "load_image", "label": "Load Vintage Photo", "params": { "source": "vintage_photo" } },\n' +
        '    { "id": "n2", "type": "denoise", "label": "Denoise", "params": { "method": "bilateral", "strength": 70, "radius": 1 } }\n' +
        '  ],\n' +
        '  "edges": [\n' +
        '    { "source": "n1", "sourcePort": "image", "target": "n2", "targetPort": "image" }\n' +
        '  ]\n' +
        '}\n' +
        'Supported node types & parameters:\n' +
        '- load_image (outputs: image): { source: "vintage_photo" | "pixel_sprite" | "night_street" }\n' +
        '- denoise (inputs: image, outputs: image): { method: "bilateral" | "median", strength: 10..100, radius: 1..2 }\n' +
        '- color_levels (inputs: image, outputs: image): { brightness: -100..100, contrast: -100..100, saturation: -100..100, gamma: 0.4..2.4, warmth: -50..50 }\n' +
        '- upscale_2x (inputs: image, outputs: image): { mode: "sharp" | "bicubic" | "nearest", sharpness: 0..100 }\n' +
        '- unsharp_mask (inputs: image, outputs: image): { amount: 0..250, radius: 1..3, threshold: 0..32 }\n' +
        '- color_quantize (inputs: image, outputs: image): { levels: 2..16, dither: "none" | "ordered" }\n' +
        '- grayscale_duotone (inputs: image, outputs: image): { mode: "duotone" | "grayscale" | "sepia", shadowHex: "#1d1147", highlightHex: "#4ef2ff", intensity: 0..100 }\n' +
        '- crop_resize (inputs: image, outputs: image): { cropTop: 0..35, cropRight: 0..35, cropBottom: 0..35, cropLeft: 0..35, scalePercent: 25..200, filter: "bilinear" | "nearest" }\n' +
        '- blend_composite (inputs: base, overlay; outputs: image): { mode: "normal" | "multiply" | "screen" | "overlay" | "difference", opacity: 0..100 }\n' +
        '- preview_output (inputs: image, outputs: image): { viewMode: "split" | "after" | "before", splitPercent: 0..100 }\n' +
        '- export_output (inputs: image): { format: "png" | "webp", quality: 50..100, filename: "restored-output" }\n' +
        'Rules: Always start with a load_image node, end with preview_output (and optional export_output), and NEVER create cycles.',
    },
    {
      role: 'user',
      text: `Design a chaiNNer node-graph image processing pipeline for this goal: ${goal.trim()}`,
    },
  ];
}

/**
 * Streams a structured node-graph pipeline from the `pipeline_architect` slot (`text.generate`, `maxTokens: 2048`).
 * Gates execution on-demand via `requireNimiRuntime({ feature: 'AI Pipeline Architect', slotId: 'pipeline_architect' })`.
 */
export async function streamGeneratePipelineChain(options: {
  readonly prompt: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<StreamArchitectOutcome> {
  if (!options.prompt.trim()) {
    return {
      status: 'failed',
      message: 'Please describe the image restoration or processing pipeline you want to design.',
    };
  }

  const guardFn = options.requireRuntimeFn ?? guardNimiRuntime;
  const runtime = await guardFn({
    feature: 'AI Pipeline Architect',
    slotId: SLOT_PIPELINE_ARCHITECT,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = runtime;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'cancelled' };
  }

  let fullText = '';
  let aborted = false;

  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: SLOT_PIPELINE_ARCHITECT },
    messages: buildArchitectMessages(options.prompt),
    maxTokens: ARCHITECT_MAX_TOKENS,
    temperature: 0.3,
  });

  const cancelStream = () => {
    aborted = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(cancelStream);
  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (aborted || options.signal?.aborted || scope.signal.aborted) {
        return { status: 'cancelled' };
      }
      if (event.type === 'delta' && event.text) {
        fullText += event.text;
        options.onDelta?.(event.text, fullText);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'AI Pipeline Architect failed'}${hint}`,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
  } catch (error) {
    if (aborted || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'cancelled' };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    unregister();
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }

  if (aborted || options.signal?.aborted || scope.signal.aborted) {
    return { status: 'cancelled' };
  }

  const parsed = parseArchitectChainResponse(fullText);
  if (!parsed.ok) {
    return { status: 'failed', message: parsed.error };
  }

  return { status: 'completed', spec: parsed.spec, rawText: fullText };
}
