import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

export const CURRENT_CHN_MIGRATION = 41;
export const DEFAULT_CHAINNER_VERSION = '0.26.1';

export interface ChnNodeData {
  readonly id: string;
  readonly schemaId: string;
  readonly inputData: Record<number, unknown>;
  readonly inputHeight?: Record<number, number>;
  readonly outputHeight?: Record<number, number>;
  readonly nodeWidth?: number;
  readonly isDisabled?: boolean;
  readonly isLocked?: boolean;
  readonly isCollapsed?: boolean;
  readonly isPassthrough?: boolean;
  readonly nodeName?: string;
}

export interface ChnNode {
  readonly id: string;
  readonly type?: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly data: ChnNodeData;
  readonly selected?: boolean;
  readonly height?: number | null;
  readonly width?: number | null;
  readonly zIndex?: number;
}

export interface ChnEdge {
  readonly id: string;
  readonly source: string;
  readonly sourceHandle?: string | null;
  readonly target: string;
  readonly targetHandle?: string | null;
  readonly type?: string;
  readonly data?: Record<string, unknown>;
}

export interface ChnViewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface ChnSaveData {
  readonly nodes: ChnNode[];
  readonly edges: ChnEdge[];
  readonly viewport: ChnViewport;
}

export interface ParsedChnSaveData extends ChnSaveData {
  readonly tamperedWith: boolean;
}

export interface RawChnSaveFile {
  readonly version: string;
  readonly content: ChnSaveData;
  readonly timestamp?: string;
  readonly checksum?: string;
  readonly migration?: number;
}

function md5Hex(value: string): string {
  return createHash('md5').update(value).digest('hex');
}

/**
 * Parses a native upstream chaiNNer `.chn` file (JSON or legacy base64-encoded JSON),
 * preserving exact MD5 checksum validation compatible with upstream chaiNNer SaveFile.ts.
 */
export function parseChnFile(raw: string): ParsedChnSaveData {
  const decoded = /^\s*\{/u.test(raw) ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const parsed = JSON.parse(decoded) as Partial<RawChnSaveFile> & Partial<ChnSaveData>;

  if (parsed.version && parsed.content) {
    const { content, checksum, migration } = parsed;
    let tamperedWith = false;
    if (checksum !== undefined) {
      tamperedWith = checksum !== md5Hex(JSON.stringify(content));
    } else if ((migration ?? 0) > 4) {
      tamperedWith = true;
    }
    return {
      nodes: Array.isArray(content.nodes) ? content.nodes : [],
      edges: Array.isArray(content.edges) ? content.edges : [],
      viewport: content.viewport ?? { x: 0, y: 0, zoom: 1 },
      tamperedWith,
    };
  }

  return {
    nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
    edges: Array.isArray(parsed.edges) ? parsed.edges : [],
    viewport: parsed.viewport ?? { x: 0, y: 0, zoom: 1 },
    tamperedWith: false,
  };
}

/**
 * Serializes a node graph into the exact native upstream chaiNNer `.chn` format
 * with MD5 checksum and migration metadata so files reopen cleanly in upstream chaiNNer.
 */
export function stringifyChnFile(
  content: ChnSaveData,
  version: string = DEFAULT_CHAINNER_VERSION,
): string {
  const sanitizedContent: ChnSaveData = {
    nodes: content.nodes.map((n) => ({
      data: {
        schemaId: n.data.schemaId,
        inputData: n.data.inputData,
        inputHeight: n.data.inputHeight,
        outputHeight: n.data.outputHeight,
        nodeWidth: n.data.nodeWidth,
        id: n.data.id,
        isDisabled: n.data.isDisabled,
        isLocked: n.data.isLocked,
        isCollapsed: n.data.isCollapsed,
        isPassthrough: n.data.isPassthrough,
        nodeName: n.data.nodeName,
      },
      id: n.id,
      position: n.position,
      type: n.type,
      selected: n.selected,
      height: n.height,
      width: n.width,
      zIndex: n.zIndex,
    })),
    edges: content.edges.map((e) => ({ ...e, data: {} })),
    viewport: content.viewport ?? { x: 0, y: 0, zoom: 1 },
  };

  const raw: Required<RawChnSaveFile> = {
    version,
    content: sanitizedContent,
    timestamp: new Date().toISOString(),
    checksum: md5Hex(JSON.stringify(sanitizedContent)),
    migration: CURRENT_CHN_MIGRATION,
  };
  return JSON.stringify(raw);
}

export async function readChnFile(filePath: string): Promise<ParsedChnSaveData> {
  return parseChnFile(await readFile(filePath, 'utf8'));
}

export async function writeChnFile(
  filePath: string,
  saveData: ChnSaveData,
  version: string = DEFAULT_CHAINNER_VERSION,
): Promise<void> {
  await writeFile(filePath, stringifyChnFile(saveData, version), 'utf8');
}

export interface BackendNodeSchemaLike {
  readonly schemaId: string;
  readonly kind: string;
  readonly inputs: readonly {
    readonly id: number;
    readonly def?: unknown;
    readonly default?: unknown;
    readonly options?: readonly { readonly value: unknown }[];
  }[];
  readonly outputs: readonly { readonly id: number }[];
}

export type BackendJsonInput =
  | { readonly type: 'edge'; readonly id: string; readonly index: number }
  | { readonly type: 'value'; readonly value: unknown };

export interface BackendJsonNode {
  readonly id: string;
  readonly schemaId: string;
  readonly inputs: BackendJsonInput[];
  readonly parent: string | null;
  readonly nodeType: string;
}

function parseHandleIndex(handle: string | null | undefined): number | null {
  if (!handle) return null;
  const lastDash = handle.lastIndexOf('-');
  if (lastDash < 0) return null;
  const num = Number(handle.slice(lastDash + 1));
  return Number.isInteger(num) ? num : null;
}

/**
 * Compiles a native `.chn` SaveData graph against live backend `/nodes` schemas into the
 * exact `JsonNode[]` wire payload accepted by upstream chaiNNer Sanic `POST /run`.
 */
export function compileChnToRunPayload(
  saveData: ChnSaveData,
  schemas: readonly BackendNodeSchemaLike[],
): BackendJsonNode[] {
  const schemaMap = new Map<string, BackendNodeSchemaLike>();
  for (const s of schemas) {
    schemaMap.set(s.schemaId, s);
  }

  const nodeSchemaById = new Map<string, BackendNodeSchemaLike>();
  for (const node of saveData.nodes) {
    const schema = schemaMap.get(node.data.schemaId);
    if (!schema) {
      throw new Error(`Unknown chaiNNer node schemaId: ${node.data.schemaId}`);
    }
    nodeSchemaById.set(node.id, schema);
  }

  // Map (targetNodeId, targetInputId) -> { sourceNodeId, sourceOutputIndex }
  const edgeByTarget = new Map<string, { sourceId: string; sourceOutputIndex: number }>();
  for (const edge of saveData.edges) {
    const srcSchema = nodeSchemaById.get(edge.source);
    if (!srcSchema) continue;
    const srcOutId = parseHandleIndex(edge.sourceHandle);
    const tgtInId = parseHandleIndex(edge.targetHandle);
    if (srcOutId === null || tgtInId === null) continue;
    const srcOutIdx = srcSchema.outputs.findIndex((o) => o.id === srcOutId);
    if (srcOutIdx < 0) continue;
    edgeByTarget.set(`${edge.target}:${tgtInId}`, {
      sourceId: edge.source,
      sourceOutputIndex: srcOutIdx,
    });
  }

  return saveData.nodes.map((node) => {
    const schema = nodeSchemaById.get(node.id)!;
    const inputs: BackendJsonInput[] = schema.inputs.map((inp) => {
      const incoming = edgeByTarget.get(`${node.id}:${inp.id}`);
      if (incoming) {
        return { type: 'edge', id: incoming.sourceId, index: incoming.sourceOutputIndex };
      }
      const rawVal = node.data.inputData?.[inp.id];
      const fallbackVal = inp.def !== undefined
        ? inp.def
        : inp.default !== undefined
          ? inp.default
          : inp.options?.[0]?.value ?? null;
      return { type: 'value', value: rawVal !== undefined ? rawVal : fallbackVal };
    });

    return {
      id: node.id,
      schemaId: node.data.schemaId,
      inputs,
      parent: null,
      nodeType: schema.kind || 'regularNode',
    };
  });
}
