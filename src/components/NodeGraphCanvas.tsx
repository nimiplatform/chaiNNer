import {
  AlertTriangle,
  LayoutGrid,
  Maximize2,
  Trash2,
  Unlink,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  NODE_DEFINITIONS,
  type ChainEdge,
  type ChainNode,
  type NodeExecutionMetric,
  type NodeParamValue,
} from '../core/types';

export interface NodeGraphCanvasProps {
  readonly nodes: readonly ChainNode[];
  readonly edges: readonly ChainEdge[];
  readonly selectedNodeId: string | null;
  readonly metrics: Readonly<Record<string, NodeExecutionMetric>>;
  readonly cycleError?: string;
  readonly onSelectNode: (nodeId: string | null) => void;
  readonly onMoveNode: (nodeId: string, x: number, y: number) => void;
  readonly onDeleteNode: (nodeId: string) => void;
  readonly onUpdateParam: (nodeId: string, key: string, value: NodeParamValue) => void;
  readonly onConnectPorts: (
    sourceNodeId: string,
    sourcePort: string,
    targetNodeId: string,
    targetPort: string,
  ) => void;
  readonly onDisconnectEdge: (edgeId: string) => void;
  readonly onAutoLayout: () => void;
}

const NODE_WIDTH = 224;
const PORT_BASE_Y = 58;
const PORT_STEP_Y = 24;

interface PendingConnection {
  readonly sourceNodeId: string;
  readonly sourcePort: string;
}

function getPortPosition(
  node: ChainNode,
  side: 'input' | 'output',
  portId: string,
): { x: number; y: number } {
  const def = NODE_DEFINITIONS[node.type];
  const list = side === 'input' ? def.inputs : def.outputs;
  const idx = Math.max(0, list.findIndex((p) => p.id === portId));
  return {
    x: side === 'input' ? node.x : node.x + NODE_WIDTH,
    y: node.y + PORT_BASE_Y + idx * PORT_STEP_Y,
  };
}

function buildBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(54, Math.abs(x2 - x1) * 0.48);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function NodeGraphCanvas({
  nodes,
  edges,
  selectedNodeId,
  metrics,
  cycleError,
  onSelectNode,
  onMoveNode,
  onDeleteNode,
  onUpdateParam,
  onConnectPorts,
  onDisconnectEdge,
  onAutoLayout,
}: NodeGraphCanvasProps) {
  const [zoom, setZoom] = useState(1);
  const [pending, setPending] = useState<PendingConnection | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const dragRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = (e.clientX - drag.startClientX) / zoom;
      const dy = (e.clientY - drag.startClientY) / zoom;
      onMoveNode(
        drag.nodeId,
        Math.max(12, Math.round(drag.origX + dx)),
        Math.max(12, Math.round(drag.origY + dy)),
      );
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [onMoveNode, zoom]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const canvasBounds = useMemo(() => {
    let maxX = 1120;
    let maxY = 580;
    for (const node of nodes) {
      if (node.x + NODE_WIDTH + 120 > maxX) maxX = node.x + NODE_WIDTH + 120;
      if (node.y + 240 > maxY) maxY = node.y + 240;
    }
    return { width: maxX, height: maxY };
  }, [nodes]);

  const handleOutputPortClick = (nodeId: string, portId: string) => {
    if (pending && pending.sourceNodeId === nodeId && pending.sourcePort === portId) {
      setPending(null);
      return;
    }
    setPending({ sourceNodeId: nodeId, sourcePort: portId });
    setSelectedEdgeId(null);
  };

  const handleInputPortClick = (nodeId: string, portId: string) => {
    if (pending) {
      onConnectPorts(pending.sourceNodeId, pending.sourcePort, nodeId, portId);
      setPending(null);
      return;
    }
    // If clicking an already wired input port with no pending source, disconnect its incoming edge
    const existing = edges.find((e) => e.target === nodeId && e.targetPort === portId);
    if (existing) {
      onDisconnectEdge(existing.id);
    }
  };

  return (
    <section
      aria-label="Node Graph Canvas"
      className="relative flex flex-1 flex-col overflow-hidden bg-[#161923]"
    >
      {/* Floating Canvas Toolbar */}
      <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-1 rounded-md border border-[#323952] bg-[#1a1e2b]/95 p-1 shadow-lg backdrop-blur">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.1).toFixed(2))))}
            title="Zoom out"
            className="rounded p-1 text-[#a5b0cc] hover:bg-[#2a3147] hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[42px] text-center font-mono text-[11px] text-[#cfd7ee]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.35, Number((z + 0.1).toFixed(2))))}
            title="Zoom in"
            className="rounded p-1 text-[#a5b0cc] hover:bg-[#2a3147] hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            title="Reset zoom"
            className="rounded p-1 text-[#a5b0cc] hover:bg-[#2a3147] hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-4 w-px bg-[#30374f]" />
          <button
            type="button"
            onClick={onAutoLayout}
            title="Auto-arrange nodes in topological order"
            className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-[#b9c4e2] hover:bg-[#2a3147] hover:text-white"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#22d3ee]" />
            Tidy DAG
          </button>
        </div>

        {pending && (
          <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-[#8b5cf6]/60 bg-[#231b3d]/95 px-2.5 py-1 text-[11px] text-[#e2d6ff] shadow-lg">
            <span>
              Connecting from <strong className="font-mono">{pending.sourceNodeId}</strong> → click an input port
            </span>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="rounded bg-[#3b2e66] px-1.5 py-0.5 text-[10px] hover:bg-[#4f3d85]"
            >
              Cancel
            </button>
          </div>
        )}

        {selectedEdgeId && (
          <button
            type="button"
            onClick={() => {
              onDisconnectEdge(selectedEdgeId);
              setSelectedEdgeId(null);
            }}
            className="pointer-events-auto flex items-center gap-1 rounded-md border border-rose-500/50 bg-rose-950/90 px-2.5 py-1 text-[11px] font-medium text-rose-200 shadow-lg hover:bg-rose-900"
          >
            <Unlink className="h-3.5 w-3.5" />
            Disconnect Wire
          </button>
        )}

        {cycleError && (
          <div
            role="alert"
            className="pointer-events-auto flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-950/90 px-2.5 py-1 text-[11px] text-amber-200 shadow-lg"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>{cycleError}</span>
          </div>
        )}
      </div>

      {/* Scrollable Graph Viewport */}
      <div
        className="chn-dot-grid relative flex-1 overflow-auto"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onSelectNode(null);
            setSelectedEdgeId(null);
            setPending(null);
          }
        }}
      >
        <div
          className="relative origin-top-left"
          style={{
            width: canvasBounds.width,
            height: canvasBounds.height,
            transform: `scale(${zoom})`,
          }}
        >
          {/* SVG Layer for Bezier Node Wires */}
          <svg
            data-testid="chn-graph-svg"
            width={canvasBounds.width}
            height={canvasBounds.height}
            viewBox={`0 0 ${canvasBounds.width} ${canvasBounds.height}`}
            className="pointer-events-none absolute inset-0"
          >
            <defs>
              <linearGradient id="chn-edge-grad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#22d3ee" />
              </linearGradient>
            </defs>

            {edges.map((edge) => {
              const srcNode = nodeMap.get(edge.source);
              const tgtNode = nodeMap.get(edge.target);
              if (!srcNode || !tgtNode) return null;
              const p1 = getPortPosition(srcNode, 'output', edge.sourcePort);
              const p2 = getPortPosition(tgtNode, 'input', edge.targetPort);
              const d = buildBezierPath(p1.x, p1.y, p2.x, p2.y);
              const isSelected = selectedEdgeId === edge.id;
              return (
                <g key={edge.id} className="pointer-events-auto cursor-pointer">
                  <path
                    d={d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedEdgeId(isSelected ? null : edge.id);
                    }}
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke={isSelected ? '#fb7185' : 'url(#chn-edge-grad)'}
                    strokeWidth={isSelected ? 3.5 : 2.5}
                    strokeLinecap="round"
                  />
                  <circle cx={p1.x} cy={p1.y} r={3} fill="#c084fc" />
                  <circle cx={p2.x} cy={p2.y} r={3} fill="#67e8f9" />
                </g>
              );
            })}
          </svg>

          {/* Draggable Node Cards */}
          {nodes.map((node) => {
            const def = NODE_DEFINITIONS[node.type];
            const metric = metrics[node.id];
            const isSelected = selectedNodeId === node.id;
            const firstSpec = def.paramSpecs[0];

            return (
              <div
                key={node.id}
                data-node-id={node.id}
                style={{
                  left: node.x,
                  top: node.y,
                  width: NODE_WIDTH,
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(node.id);
                  setSelectedEdgeId(null);
                }}
                className={`absolute select-none rounded-lg border bg-[#1f2433]/95 shadow-[0_10px_28px_rgba(0,0,0,0.45)] transition-shadow ${
                  isSelected
                    ? 'border-[#8b5cf6] ring-2 ring-[#8b5cf6]/35'
                    : 'border-[#343b54] hover:border-[#4b5578]'
                }`}
              >
                {/* Category Accent Bar */}
                <div
                  className="h-[3px] w-full rounded-t-lg"
                  style={{ backgroundColor: def.accent }}
                />

                {/* Draggable Node Header */}
                <div
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest('button')) return;
                    e.stopPropagation();
                    onSelectNode(node.id);
                    dragRef.current = {
                      nodeId: node.id,
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origX: node.x,
                      origY: node.y,
                    };
                  }}
                  className="flex cursor-grab items-center justify-between border-b border-[#2c3349] bg-[#252b3d] px-2.5 py-1.5 active:cursor-grabbing"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11px] font-bold tracking-wide text-[#eef2ff]">
                      {node.label}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete ${node.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteNode(node.id);
                    }}
                    className="ml-1 rounded p-0.5 text-[#7a84a3] hover:bg-rose-500/20 hover:text-rose-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>

                {/* Ports Row */}
                <div className="relative space-y-1 px-3 py-2">
                  {Math.max(def.inputs.length, def.outputs.length) > 0 && (
                    <div className="space-y-1.5">
                      {Array.from({
                        length: Math.max(def.inputs.length, def.outputs.length),
                      }).map((_, rowIndex) => {
                        const inp = def.inputs[rowIndex];
                        const out = def.outputs[rowIndex];
                        const inpConnected =
                          inp &&
                          edges.some((e) => e.target === node.id && e.targetPort === inp.id);
                        const outPending =
                          out &&
                          pending?.sourceNodeId === node.id &&
                          pending?.sourcePort === out.id;
                        return (
                          <div
                            key={rowIndex}
                            className="relative flex h-5 items-center justify-between text-[10px]"
                          >
                            {inp ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`Input port ${inp.label} on ${node.label}`}
                                  title={
                                    pending
                                      ? `Connect to ${inp.label}`
                                      : inpConnected
                                        ? `Click to disconnect ${inp.label}`
                                        : `Input: ${inp.label}`
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleInputPortClick(node.id, inp.id);
                                  }}
                                  className={`-ml-[18px] h-3.5 w-3.5 rounded-full border-2 transition-transform hover:scale-125 ${
                                    pending
                                      ? 'border-[#67e8f9] bg-[#0e7490] shadow-[0_0_8px_#22d3ee]'
                                      : inpConnected
                                        ? 'border-[#67e8f9] bg-[#22d3ee]'
                                        : 'border-[#67e8f9] bg-[#161923]'
                                  }`}
                                />
                                <span className="text-[#a5b0cc]">{inp.label}</span>
                              </div>
                            ) : (
                              <span />
                            )}

                            {out ? (
                              <div className="flex items-center gap-1.5">
                                <span className="text-[#a5b0cc]">{out.label}</span>
                                <button
                                  type="button"
                                  aria-label={`Output port ${out.label} on ${node.label}`}
                                  title={`Wire from ${out.label}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleOutputPortClick(node.id, out.id);
                                  }}
                                  className={`-mr-[18px] h-3.5 w-3.5 rounded-full border-2 transition-transform hover:scale-125 ${
                                    outPending
                                      ? 'border-white bg-[#a855f7] shadow-[0_0_10px_#a855f7]'
                                      : 'border-[#c084fc] bg-[#8b5cf6]'
                                  }`}
                                />
                              </div>
                            ) : (
                              <span />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Compact Inline Primary Parameter */}
                  {firstSpec && (
                    <div className="mt-1.5 border-t border-[#2a3046] pt-1.5">
                      {firstSpec.kind === 'select' && firstSpec.options ? (
                        <select
                          aria-label={`${node.label} ${firstSpec.label}`}
                          value={String(node.params[firstSpec.key] ?? def.defaultParams[firstSpec.key])}
                          onChange={(e) => onUpdateParam(node.id, firstSpec.key, e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          className="w-full rounded border border-[#353d59] bg-[#151822] px-1.5 py-1 text-[10px] text-[#dce3f5] focus:border-[#22d3ee] focus:outline-none"
                        >
                          {firstSpec.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : firstSpec.kind === 'range' ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between text-[10px] text-[#96a0bc]">
                            <span>{firstSpec.label}</span>
                            <span className="font-mono text-[#67e8f9]">
                              {String(node.params[firstSpec.key] ?? def.defaultParams[firstSpec.key])}
                              {firstSpec.unit ?? ''}
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label={`${node.label} ${firstSpec.label}`}
                            min={firstSpec.min}
                            max={firstSpec.max}
                            step={firstSpec.step}
                            value={Number(node.params[firstSpec.key] ?? def.defaultParams[firstSpec.key])}
                            onChange={(e) =>
                              onUpdateParam(node.id, firstSpec.key, Number(e.target.value))
                            }
                            onClick={(e) => e.stopPropagation()}
                            className="chn-slider h-1 w-full"
                          />
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>

                {/* Live Node Metric Footer (W×H & ms) */}
                <div className="flex items-center justify-between rounded-b-lg border-t border-[#292f44] bg-[#171a25] px-2.5 py-1 font-mono text-[10px]">
                  <span className="text-[#8e98b6]">
                    {metric && metric.width > 0
                      ? `${metric.width}×${metric.height}`
                      : 'Idle'}
                  </span>
                  <span
                    className={
                      metric?.status === 'ok'
                        ? 'text-emerald-400'
                        : metric?.status === 'error'
                          ? 'text-rose-400'
                          : 'text-[#6e7794]'
                    }
                  >
                    {metric && metric.status === 'ok'
                      ? `${metric.durationMs.toFixed(1)} ms`
                      : metric?.status === 'error'
                        ? 'ERR'
                        : '—'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
