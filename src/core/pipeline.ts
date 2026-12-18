import {
  adjustColorLevels,
  applyGrayscaleDuotone,
  blendComposite,
  cropAndResize,
  denoiseImage,
  quantizeColors,
  unsharpMask,
  upscale2x,
} from './image-ops';
import { cloneImageBuffer, getSampleImage } from './samples';
import {
  NODE_DEFINITIONS,
  type ChainEdge,
  type ChainGraph,
  type ChainNode,
  type ImageBuffer,
  type NodeExecutionMetric,
  type PipelineExecutionResult,
  type SampleImageId,
} from './types';

export type TopologicalSortResult =
  | { readonly ok: true; readonly order: readonly string[] }
  | { readonly ok: false; readonly error: string; readonly cycleNodes: readonly string[] };

/**
 * Deterministic Kahn topological sort with explicit cycle detection.
 */
export function topologicalSortNodes(
  nodes: readonly Pick<ChainNode, 'id' | 'x' | 'y'>[],
  edges: readonly Pick<ChainEdge, 'source' | 'target'>[],
): TopologicalSortResult {
  const nodeMap = new Map<string, Pick<ChainNode, 'id' | 'x' | 'y'>>();
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodes) {
    nodeMap.set(node.id, node);
    inDegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  const seenEdge = new Set<string>();
  for (const edge of edges) {
    if (!nodeMap.has(edge.source) || !nodeMap.has(edge.target)) {
      continue;
    }
    if (edge.source === edge.target) {
      return {
        ok: false,
        error: `Cycle detected: node "${edge.source}" cannot connect to itself.`,
        cycleNodes: [edge.source],
      };
    }
    const edgeKey = `${edge.source}=>${edge.target}`;
    if (seenEdge.has(edgeKey)) continue;
    seenEdge.add(edgeKey);
    adjacency.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const compareNodes = (aId: string, bId: string): number => {
    const a = nodeMap.get(aId)!;
    const b = nodeMap.get(bId)!;
    if (a.x !== b.x) return a.x - b.x;
    if (a.y !== b.y) return a.y - b.y;
    return a.id.localeCompare(b.id);
  };

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }
  queue.sort(compareNodes);

  const order: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    order.push(current);
    const neighbors = adjacency.get(current) ?? [];
    for (const next of neighbors) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) {
        queue.push(next);
        queue.sort(compareNodes);
      }
    }
  }

  if (order.length < nodes.length) {
    const cycleNodes = nodes
      .filter((n) => (inDegree.get(n.id) ?? 0) > 0)
      .map((n) => n.id);
    return {
      ok: false,
      error: `Cycle detected in node graph involving: ${cycleNodes.join(', ')}`,
      cycleNodes,
    };
  }

  return { ok: true, order };
}

/**
 * Checks whether adding an edge source -> target would introduce a cycle.
 */
export function wouldCreateCycle(
  nodes: readonly Pick<ChainNode, 'id' | 'x' | 'y'>[],
  edges: readonly Pick<ChainEdge, 'source' | 'target'>[],
  source: string,
  target: string,
): boolean {
  if (source === target) return true;
  const candidate = [...edges, { source, target }];
  return !topologicalSortNodes(nodes, candidate).ok;
}

/**
 * Computes clean left-to-right layered canvas coordinates from topological depth.
 */
export function autoLayoutNodes(
  nodes: readonly ChainNode[],
  edges: readonly ChainEdge[],
): ChainNode[] {
  const sorted = topologicalSortNodes(nodes, edges);
  const order = sorted.ok ? sorted.order : nodes.map((n) => n.id);
  const depth = new Map<string, number>();

  for (const id of order) {
    depth.set(id, 0);
  }
  for (const id of order) {
    const d = depth.get(id) ?? 0;
    for (const edge of edges) {
      if (edge.source === id) {
        const cur = depth.get(edge.target) ?? 0;
        if (d + 1 > cur) {
          depth.set(edge.target, d + 1);
        }
      }
    }
  }

  const columns = new Map<number, string[]>();
  for (const id of order) {
    const col = depth.get(id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(id);
    columns.set(col, list);
  }

  const posMap = new Map<string, { x: number; y: number }>();
  const colSpacing = 276;
  const rowSpacing = 200;

  for (const [col, ids] of columns.entries()) {
    ids.forEach((id, rowIdx) => {
      posMap.set(id, {
        x: 44 + col * colSpacing,
        y: 52 + rowIdx * rowSpacing,
      });
    });
  }

  return nodes.map((node) => {
    const pos = posMap.get(node.id);
    return pos ? { ...node, x: pos.x, y: pos.y } : node;
  });
}

function numParam(
  params: Record<string, string | number | boolean>,
  key: string,
  fallback: number,
): number {
  const val = params[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function strParam(
  params: Record<string, string | number | boolean>,
  key: string,
  fallback: string,
): string {
  const val = params[key];
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Executes a visual node-graph image processing pipeline in topological DAG order.
 * Returns per-node pixel ImageBuffers, execution timings (ms), dimensions, and final preview.
 */
export function executePipeline(
  graph: Pick<ChainGraph, 'nodes' | 'edges'>,
  customImages: Readonly<Record<string, ImageBuffer>> = {},
): PipelineExecutionResult {
  const startAll = nowMs();
  const sortResult = topologicalSortNodes(graph.nodes, graph.edges);

  if (!sortResult.ok) {
    return {
      ok: false,
      error: sortResult.error,
      cycleNodes: sortResult.cycleNodes,
      order: [],
      outputs: {},
      sourceImage: null,
      finalImage: null,
      finalNodeId: null,
      metrics: {},
      totalMs: Number((nowMs() - startAll).toFixed(2)),
    };
  }

  const nodeById = new Map<string, ChainNode>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
  }

  // Incoming edges per target node & port
  const incomingByTarget = new Map<string, ChainEdge[]>();
  for (const edge of graph.edges) {
    const list = incomingByTarget.get(edge.target) ?? [];
    list.push(edge);
    incomingByTarget.set(edge.target, list);
  }

  const outputs: Record<string, ImageBuffer> = {};
  const metrics: Record<string, NodeExecutionMetric> = {};
  let sourceImage: ImageBuffer | null = null;
  let previewImage: ImageBuffer | null = null;
  let previewNodeId: string | null = null;
  let lastProcessedImage: ImageBuffer | null = null;
  let lastProcessedNodeId: string | null = null;

  const resolveInputImage = (nodeId: string, portId: string): ImageBuffer | null => {
    const incoming = incomingByTarget.get(nodeId) ?? [];
    const exact = incoming.find((e) => e.targetPort === portId);
    const candidate = exact ?? incoming[0];
    if (!candidate) return null;
    return outputs[candidate.source] ?? null;
  };

  for (const nodeId of sortResult.order) {
    const node = nodeById.get(nodeId);
    if (!node) continue;
    const def = NODE_DEFINITIONS[node.type];
    const params = { ...def.defaultParams, ...node.params };
    const t0 = nowMs();

    try {
      let result: ImageBuffer | null = null;

      if (node.type === 'load_image') {
        const source = strParam(params, 'source', 'vintage_photo');
        if (source === 'custom' && customImages[node.id]) {
          result = cloneImageBuffer(customImages[node.id]);
        } else if (source === 'custom' && customImages.__default) {
          result = cloneImageBuffer(customImages.__default);
        } else {
          const sampleId: SampleImageId =
            source === 'pixel_sprite' || source === 'night_street' ? source : 'vintage_photo';
          result = getSampleImage(sampleId);
        }
        if (!sourceImage) {
          sourceImage = result;
        }
      } else if (node.type === 'blend_composite') {
        const base = resolveInputImage(node.id, 'base');
        const overlay = resolveInputImage(node.id, 'overlay');
        if (base && overlay) {
          const modeRaw = strParam(params, 'mode', 'overlay');
          const mode =
            modeRaw === 'normal' ||
            modeRaw === 'multiply' ||
            modeRaw === 'screen' ||
            modeRaw === 'difference'
              ? modeRaw
              : 'overlay';
          result = blendComposite(base, overlay, mode, numParam(params, 'opacity', 60));
        } else if (base || overlay) {
          result = cloneImageBuffer((base ?? overlay)!);
        }
      } else {
        const input = resolveInputImage(node.id, 'image');
        if (input) {
          switch (node.type) {
            case 'upscale_2x': {
              const modeRaw = strParam(params, 'mode', 'sharp');
              const mode =
                modeRaw === 'bicubic' || modeRaw === 'nearest' ? modeRaw : 'sharp';
              result = upscale2x(input, mode, numParam(params, 'sharpness', 45));
              break;
            }
            case 'unsharp_mask': {
              result = unsharpMask(
                input,
                numParam(params, 'amount', 110),
                numParam(params, 'radius', 1),
                numParam(params, 'threshold', 4),
              );
              break;
            }
            case 'denoise': {
              const methodRaw = strParam(params, 'method', 'bilateral');
              const method = methodRaw === 'median' ? 'median' : 'bilateral';
              result = denoiseImage(
                input,
                method,
                numParam(params, 'strength', 65),
                numParam(params, 'radius', 1),
              );
              break;
            }
            case 'color_levels': {
              result = adjustColorLevels(
                input,
                numParam(params, 'brightness', 0),
                numParam(params, 'contrast', 0),
                numParam(params, 'saturation', 0),
                numParam(params, 'gamma', 1),
                numParam(params, 'warmth', 0),
              );
              break;
            }
            case 'color_quantize': {
              const ditherRaw = strParam(params, 'dither', 'ordered');
              const dither = ditherRaw === 'none' ? 'none' : 'ordered';
              result = quantizeColors(input, numParam(params, 'levels', 6), dither);
              break;
            }
            case 'grayscale_duotone': {
              const modeRaw = strParam(params, 'mode', 'duotone');
              const mode =
                modeRaw === 'grayscale' || modeRaw === 'sepia' ? modeRaw : 'duotone';
              result = applyGrayscaleDuotone(
                input,
                mode,
                strParam(params, 'shadowHex', '#1d1147'),
                strParam(params, 'highlightHex', '#4ef2ff'),
                numParam(params, 'intensity', 90),
              );
              break;
            }
            case 'crop_resize': {
              const filterRaw = strParam(params, 'filter', 'bilinear');
              const filter = filterRaw === 'nearest' ? 'nearest' : 'bilinear';
              result = cropAndResize(
                input,
                numParam(params, 'cropTop', 0),
                numParam(params, 'cropRight', 0),
                numParam(params, 'cropBottom', 0),
                numParam(params, 'cropLeft', 0),
                numParam(params, 'scalePercent', 100),
                filter,
              );
              break;
            }
            case 'preview_output':
            case 'export_output': {
              result = cloneImageBuffer(input);
              break;
            }
          }
        }
      }

      const elapsed = Number((nowMs() - t0).toFixed(2));
      if (result) {
        outputs[node.id] = result;
        metrics[node.id] = {
          nodeId: node.id,
          status: 'ok',
          durationMs: elapsed,
          width: result.width,
          height: result.height,
        };
        lastProcessedImage = result;
        lastProcessedNodeId = node.id;
        if (node.type === 'preview_output') {
          previewImage = result;
          previewNodeId = node.id;
        }
      } else {
        metrics[node.id] = {
          nodeId: node.id,
          status: 'idle',
          durationMs: elapsed,
          width: 0,
          height: 0,
        };
      }
    } catch (error) {
      metrics[node.id] = {
        nodeId: node.id,
        status: 'error',
        durationMs: Number((nowMs() - t0).toFixed(2)),
        width: 0,
        height: 0,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  return {
    ok: true,
    order: sortResult.order,
    outputs,
    sourceImage,
    finalImage: previewImage ?? lastProcessedImage,
    finalNodeId: previewNodeId ?? lastProcessedNodeId,
    metrics,
    totalMs: Number((nowMs() - startAll).toFixed(2)),
  };
}
