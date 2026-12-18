import { autoLayoutNodes, topologicalSortNodes } from './pipeline';
import { createStarterChains } from './presets';
import {
  createEdgeId,
  createNodeId,
  isValidNodeType,
  NODE_DEFINITIONS,
  type ChainEdge,
  type ChainGraph,
  type ChainNode,
  type ChainWorkspace,
  type NodeParamValue,
} from './types';

export const WORKSPACE_STORAGE_KEY = 'chainner.nimi.workspace.v1';

export function createDefaultWorkspace(): ChainWorkspace {
  const chains = createStarterChains();
  return {
    version: 1,
    activeChainId: chains[0].id,
    chains,
    autoRun: true,
  };
}

function sanitizeParams(
  raw: unknown,
  defaults: Readonly<Record<string, NodeParamValue>>,
): Record<string, NodeParamValue> {
  const result: Record<string, NodeParamValue> = { ...defaults };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      result[k] = v;
    }
  }
  return result;
}

export interface ChnFilePayload {
  readonly format: 'chainner.chn.json';
  readonly schemaVersion: 1;
  readonly exportedAt: string;
  readonly chain: {
    readonly id: string;
    readonly name: string;
    readonly description: string;
    readonly nodes: readonly ChainNode[];
    readonly edges: readonly ChainEdge[];
  };
}

export function exportChainToChnJson(
  chain: ChainGraph,
  exportedAt: string = new Date().toISOString(),
): string {
  const payload: ChnFilePayload = {
    format: 'chainner.chn.json',
    schemaVersion: 1,
    exportedAt,
    chain: {
      id: chain.id,
      name: chain.name,
      description: chain.description,
      nodes: chain.nodes,
      edges: chain.edges,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export type ImportChainResult =
  | { readonly ok: true; readonly chain: ChainGraph }
  | { readonly ok: false; readonly error: string };

/**
 * Validates and imports a `.chn.json` chain file, checking node types, ports, and DAG acyclicity.
 */
export function importChainFromChnJson(
  rawJson: string,
  nowIso: string = new Date().toISOString(),
): ImportChainResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in .chn.json file.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Chain file root must be a JSON object.' };
  }

  const root = parsed as Record<string, unknown>;
  const container =
    root.chain && typeof root.chain === 'object' && !Array.isArray(root.chain)
      ? (root.chain as Record<string, unknown>)
      : root;

  if (!Array.isArray(container.nodes) || container.nodes.length === 0) {
    return { ok: false, error: 'Chain JSON must include a non-empty `nodes` array.' };
  }

  const seenIds = new Set<string>();
  const nodes: ChainNode[] = [];
  let needsAutoLayout = false;

  for (let i = 0; i < container.nodes.length; i += 1) {
    const rawNode = container.nodes[i];
    if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) {
      return { ok: false, error: `Node at index ${i} is not a valid object.` };
    }
    const rec = rawNode as Record<string, unknown>;
    if (!isValidNodeType(rec.type)) {
      return { ok: false, error: `Unsupported node type: "${String(rec.type)}".` };
    }
    const def = NODE_DEFINITIONS[rec.type];
    const id =
      typeof rec.id === 'string' && rec.id.trim()
        ? rec.id.trim().slice(0, 64)
        : createNodeId(`n${i}`);
    if (seenIds.has(id)) {
      return { ok: false, error: `Duplicate node id "${id}" in chain JSON.` };
    }
    seenIds.add(id);

    const hasPos =
      typeof rec.x === 'number' &&
      Number.isFinite(rec.x) &&
      typeof rec.y === 'number' &&
      Number.isFinite(rec.y);
    if (!hasPos) needsAutoLayout = true;

    nodes.push({
      id,
      type: rec.type,
      label:
        typeof rec.label === 'string' && rec.label.trim()
          ? rec.label.trim().slice(0, 48)
          : def.shortTitle,
      x: hasPos ? (rec.x as number) : 44 + i * 260,
      y: hasPos ? (rec.y as number) : 110,
      params: sanitizeParams(rec.params, def.defaultParams),
    });
  }

  const rawEdges = Array.isArray(container.edges) ? container.edges : [];
  const edges: ChainEdge[] = [];
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  for (let i = 0; i < rawEdges.length; i += 1) {
    const rawEdge = rawEdges[i];
    if (!rawEdge || typeof rawEdge !== 'object' || Array.isArray(rawEdge)) continue;
    const rec = rawEdge as Record<string, unknown>;
    const source = typeof rec.source === 'string' ? rec.source.trim() : '';
    const target = typeof rec.target === 'string' ? rec.target.trim() : '';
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
      id:
        typeof rec.id === 'string' && rec.id.trim()
          ? rec.id.trim()
          : createEdgeId(source, sourcePort, target, targetPort),
      source,
      sourcePort,
      target,
      targetPort,
    });
  }

  const dagCheck = topologicalSortNodes(nodes, edges);
  if (!dagCheck.ok) {
    return { ok: false, error: dagCheck.error };
  }

  const laidOutNodes = needsAutoLayout ? autoLayoutNodes(nodes, edges) : nodes;

  const name =
    typeof container.name === 'string' && container.name.trim()
      ? container.name.trim().slice(0, 64)
      : 'Imported Chain';

  const description =
    typeof container.description === 'string' && container.description.trim()
      ? container.description.trim().slice(0, 220)
      : 'Imported .chn.json node-graph image processing pipeline.';

  return {
    ok: true,
    chain: {
      id: createNodeId('chn'),
      name,
      description,
      nodes: laidOutNodes,
      edges,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export function loadWorkspace(): ChainWorkspace {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createDefaultWorkspace();
  }
  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (!raw) return createDefaultWorkspace();
    const parsed = JSON.parse(raw) as Partial<ChainWorkspace>;
    if (!parsed || !Array.isArray(parsed.chains) || parsed.chains.length === 0) {
      return createDefaultWorkspace();
    }

    const validChains: ChainGraph[] = [];
    for (const candidate of parsed.chains) {
      if (
        candidate &&
        typeof candidate.id === 'string' &&
        typeof candidate.name === 'string' &&
        Array.isArray(candidate.nodes) &&
        Array.isArray(candidate.edges) &&
        candidate.nodes.length > 0 &&
        candidate.nodes.every((n) => n && isValidNodeType(n.type))
      ) {
        validChains.push(candidate);
      }
    }

    if (validChains.length === 0) return createDefaultWorkspace();
    const activeChainId = validChains.some((c) => c.id === parsed.activeChainId)
      ? parsed.activeChainId!
      : validChains[0].id;

    return {
      version: 1,
      activeChainId,
      chains: validChains,
      autoRun: parsed.autoRun !== false,
    };
  } catch {
    return createDefaultWorkspace();
  }
}

export function saveWorkspace(workspace: ChainWorkspace): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore quota or storage restriction errors cleanly.
  }
}
