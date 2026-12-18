import {
  Download,
  FolderOpen,
  ImagePlus,
  Layers,
  SlidersHorizontal,
  SplitSquareHorizontal,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resizeBilinear } from '../core/image-ops';
import { exportImageBufferToDataUrl } from '../core/samples';
import {
  NODE_DEFINITIONS,
  type ChainEdge,
  type ChainGraph,
  type ChainNode,
  type ImageBuffer,
  type NodeParamValue,
  type PipelineExecutionResult,
} from '../core/types';

export interface PreviewInspectorProps {
  readonly activeChain: ChainGraph;
  readonly chains: readonly ChainGraph[];
  readonly execution: PipelineExecutionResult;
  readonly selectedNode: ChainNode | null;
  readonly onUpdateParam: (nodeId: string, key: string, value: NodeParamValue) => void;
  readonly onUpdateNodeLabel: (nodeId: string, label: string) => void;
  readonly onUploadCustomImage: (nodeId: string, file: File) => Promise<void>;
  readonly onDisconnectEdge: (edgeId: string) => void;
  readonly onSelectChain: (chainId: string) => void;
  readonly onDeleteChain: (chainId: string) => void;
}

type InspectorTab = 'inspector' | 'chains';
type ViewMode = 'split' | 'after' | 'before';

export function PreviewInspector({
  activeChain,
  chains,
  execution,
  selectedNode,
  onUpdateParam,
  onUpdateNodeLabel,
  onUploadCustomImage,
  onDisconnectEdge,
  onSelectChain,
  onDeleteChain,
}: PreviewInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>('inspector');
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [splitPercent, setSplitPercent] = useState(52);
  const [uploadStatus, setUploadStatus] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewImage: ImageBuffer | null = execution.finalImage;
  const sourceImage: ImageBuffer | null = execution.sourceImage;

  // Render pixel-accurate Before/After Split, After, or Before onto HTML5 <canvas>
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const target = viewMode === 'before' ? (sourceImage ?? previewImage) : (previewImage ?? sourceImage);
    if (!target) {
      canvas.width = 240;
      canvas.height = 160;
      ctx.clearRect(0, 0, 240, 160);
      return;
    }

    const { width, height } = target;
    canvas.width = width;
    canvas.height = height;

    const composed = new Uint8ClampedArray(target.data);

    if (viewMode === 'split' && sourceImage && previewImage) {
      const alignedBefore =
        sourceImage.width === width && sourceImage.height === height
          ? sourceImage
          : resizeBilinear(sourceImage, width, height);
      const splitX = Math.round((splitPercent / 100) * width);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < splitX; x += 1) {
          const i = (y * width + x) * 4;
          composed[i] = alignedBefore.data[i];
          composed[i + 1] = alignedBefore.data[i + 1];
          composed[i + 2] = alignedBefore.data[i + 2];
          composed[i + 3] = alignedBefore.data[i + 3];
        }
      }
    }

    if (typeof ImageData !== 'undefined') {
      const imgData = new ImageData(composed, width, height);
      ctx.putImageData(imgData, 0, 0);
    } else if (typeof ctx.createImageData === 'function') {
      const imgData = ctx.createImageData(width, height);
      imgData.data.set(composed);
      ctx.putImageData(imgData, 0, 0);
    }
  }, [previewImage, sourceImage, splitPercent, viewMode]);

  const handleExportImage = (format: 'png' | 'webp') => {
    if (!previewImage) return;
    const dataUrl = exportImageBufferToDataUrl(previewImage, format, 92);
    if (!dataUrl) return;
    const a = document.createElement('a');
    const safeName = activeChain.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'chainner-output';
    a.href = dataUrl;
    a.download = `${safeName}.${format}`;
    a.click();
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file || !selectedNode || selectedNode.type !== 'load_image') return;
    setUploadStatus('Decoding image…');
    try {
      await onUploadCustomImage(selectedNode.id, file);
      setUploadStatus(`Loaded "${file.name}"`);
    } catch (err) {
      setUploadStatus(err instanceof Error ? err.message : 'Failed to load image.');
    }
  };

  const selectedDef = selectedNode ? NODE_DEFINITIONS[selectedNode.type] : null;
  const connectedEdges: readonly ChainEdge[] = selectedNode
    ? activeChain.edges.filter(
        (e) => e.source === selectedNode.id || e.target === selectedNode.id,
      )
    : [];

  return (
    <aside
      aria-label="Output Preview and Inspector"
      className="flex w-[348px] shrink-0 flex-col border-l border-[#2b3146] bg-[#181c28]"
    >
      {/* Live Image Output Preview */}
      <div className="border-b border-[#272c40] p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <SplitSquareHorizontal className="h-3.5 w-3.5 text-[#22d3ee]" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#cfd6ec]">
              Live Output Preview
            </span>
          </div>
          <span className="rounded bg-[#22273a] px-1.5 py-0.5 font-mono text-[10px] text-[#67e8f9]">
            {previewImage ? `${previewImage.width}×${previewImage.height}` : 'No output'}
          </span>
        </div>

        {/* Canvas Container with Split Overlay Line */}
        <div className="chn-checkerboard relative flex h-[206px] w-full items-center justify-center overflow-hidden rounded-md border border-[#323952]">
          <canvas
            ref={canvasRef}
            data-testid="chn-preview-canvas"
            className="max-h-full max-w-full object-contain"
          />
          {viewMode === 'split' && previewImage && sourceImage && (
            <>
              <div
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#22d3ee] shadow-[0_0_8px_#22d3ee]"
                style={{ left: `${splitPercent}%` }}
              />
              <span className="pointer-events-none absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#cbd5e1]">
                Before
              </span>
              <span className="pointer-events-none absolute right-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[#67e8f9]">
                After
              </span>
            </>
          )}
        </div>

        {/* Before / After Mode & Split Slider */}
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-1">
            {(['split', 'after', 'before'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setViewMode(m)}
                className={`flex-1 rounded py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors ${
                  viewMode === m
                    ? 'bg-[#8b5cf6] text-white'
                    : 'bg-[#222738] text-[#98a3bf] hover:bg-[#2c334a] hover:text-white'
                }`}
              >
                {m === 'split' ? 'Split' : m === 'after' ? 'Output' : 'Source'}
              </button>
            ))}
          </div>

          {viewMode === 'split' && (
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-[#8d97b5]">Split</span>
              <input
                type="range"
                aria-label="Before and after split position"
                min={0}
                max={100}
                value={splitPercent}
                onChange={(e) => setSplitPercent(Number(e.target.value))}
                className="chn-slider h-1 flex-1"
              />
              <span className="w-8 text-right font-mono text-[10px] text-[#67e8f9]">
                {splitPercent}%
              </span>
            </div>
          )}

          {/* Export PNG / WebP */}
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={!previewImage}
              onClick={() => handleExportImage('png')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded border border-[#343c57] bg-[#22283a] px-2 py-1.5 text-[11px] font-medium text-[#dce3f8] hover:border-[#22d3ee]/60 hover:bg-[#2a3148] disabled:opacity-40"
            >
              <Download className="h-3 w-3 text-[#22d3ee]" />
              Export PNG
            </button>
            <button
              type="button"
              disabled={!previewImage}
              onClick={() => handleExportImage('webp')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded border border-[#343c57] bg-[#22283a] px-2 py-1.5 text-[11px] font-medium text-[#dce3f8] hover:border-[#8b5cf6]/60 hover:bg-[#2a3148] disabled:opacity-40"
            >
              <Download className="h-3 w-3 text-[#c084fc]" />
              Export WebP
            </button>
          </div>
        </div>
      </div>

      {/* Inspector / Saved Chains Tabs */}
      <div className="grid grid-cols-2 gap-1 border-b border-[#272c40] bg-[#151823] p-1.5">
        <button
          type="button"
          onClick={() => setTab('inspector')}
          className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] font-semibold transition-colors ${
            tab === 'inspector'
              ? 'bg-[#282f44] text-white'
              : 'text-[#8e98b6] hover:text-white'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Node Inspector
        </button>
        <button
          type="button"
          onClick={() => setTab('chains')}
          className={`flex items-center justify-center gap-1.5 rounded py-1 text-[11px] font-semibold transition-colors ${
            tab === 'chains'
              ? 'bg-[#282f44] text-white'
              : 'text-[#8e98b6] hover:text-white'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          Saved Chains ({chains.length})
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {tab === 'inspector' ? (
          selectedNode && selectedDef ? (
            <div className="space-y-3">
              <div className="rounded-md border border-[#2f3650] bg-[#1f2433] p-2.5">
                <div className="mb-1 flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: selectedDef.accent }}
                  />
                  <input
                    type="text"
                    aria-label="Selected node label"
                    value={selectedNode.label}
                    onChange={(e) => onUpdateNodeLabel(selectedNode.id, e.target.value)}
                    className="flex-1 bg-transparent text-xs font-bold text-white focus:outline-none"
                  />
                </div>
                <p className="text-[11px] text-[#8d97b5]">{selectedDef.description}</p>
              </div>

              {/* Local File Dropzone for Load Image */}
              {selectedNode.type === 'load_image' && (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleFileSelected(e.dataTransfer.files?.[0]);
                  }}
                  className="rounded-md border border-dashed border-[#495377] bg-[#141723] p-3 text-center"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => void handleFileSelected(e.target.files?.[0])}
                  />
                  <ImagePlus className="mx-auto mb-1 h-5 w-5 text-[#a78bfa]" />
                  <div className="text-[11px] font-medium text-[#dce3f8]">
                    Drop local PNG / JPEG / WebP
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-1.5 inline-flex items-center gap-1 rounded bg-[#2a3149] px-2.5 py-1 text-[10px] font-semibold text-[#67e8f9] hover:bg-[#353d5b]"
                  >
                    <FolderOpen className="h-3 w-3" />
                    Choose Local File
                  </button>
                  {uploadStatus && (
                    <div className="mt-1.5 text-[10px] text-emerald-300">{uploadStatus}</div>
                  )}
                </div>
              )}

              {/* Live Parameter Controls */}
              <div className="space-y-2.5">
                {selectedDef.paramSpecs.map((spec) => {
                  const val = selectedNode.params[spec.key] ?? selectedDef.defaultParams[spec.key];
                  return (
                    <div key={spec.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <label
                          htmlFor={`param-${selectedNode.id}-${spec.key}`}
                          className="font-medium text-[#c5cee6]"
                        >
                          {spec.label}
                        </label>
                        {spec.kind === 'range' && (
                          <span className="font-mono text-[11px] text-[#67e8f9]">
                            {String(val)}
                            {spec.unit ?? ''}
                          </span>
                        )}
                      </div>

                      {spec.kind === 'range' && (
                        <input
                          id={`param-${selectedNode.id}-${spec.key}`}
                          type="range"
                          min={spec.min}
                          max={spec.max}
                          step={spec.step}
                          value={Number(val)}
                          onChange={(e) =>
                            onUpdateParam(selectedNode.id, spec.key, Number(e.target.value))
                          }
                          className="chn-slider h-1.5 w-full"
                        />
                      )}

                      {spec.kind === 'select' && spec.options && (
                        <select
                          id={`param-${selectedNode.id}-${spec.key}`}
                          value={String(val)}
                          onChange={(e) => onUpdateParam(selectedNode.id, spec.key, e.target.value)}
                          className="w-full rounded border border-[#343c57] bg-[#131620] px-2 py-1.5 text-xs text-[#e6eaf6] focus:border-[#22d3ee] focus:outline-none"
                        >
                          {spec.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )}

                      {spec.kind === 'color' && (
                        <div className="flex items-center gap-2">
                          <input
                            id={`param-${selectedNode.id}-${spec.key}`}
                            type="color"
                            value={String(val)}
                            onChange={(e) =>
                              onUpdateParam(selectedNode.id, spec.key, e.target.value)
                            }
                            className="h-7 w-10 cursor-pointer rounded border border-[#343c57] bg-transparent"
                          />
                          <input
                            type="text"
                            value={String(val)}
                            onChange={(e) =>
                              onUpdateParam(selectedNode.id, spec.key, e.target.value)
                            }
                            className="flex-1 rounded border border-[#343c57] bg-[#131620] px-2 py-1 font-mono text-xs text-[#e6eaf6]"
                          />
                        </div>
                      )}

                      {spec.kind === 'text' && (
                        <input
                          id={`param-${selectedNode.id}-${spec.key}`}
                          type="text"
                          value={String(val)}
                          onChange={(e) =>
                            onUpdateParam(selectedNode.id, spec.key, e.target.value)
                          }
                          className="w-full rounded border border-[#343c57] bg-[#131620] px-2 py-1.5 text-xs text-[#e6eaf6] focus:border-[#22d3ee] focus:outline-none"
                        />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Connected Wires */}
              {connectedEdges.length > 0 && (
                <div className="space-y-1.5 border-t border-[#282e42] pt-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8994b3]">
                    Connections ({connectedEdges.length})
                  </div>
                  {connectedEdges.map((edge) => (
                    <div
                      key={edge.id}
                      className="flex items-center justify-between rounded border border-[#2d344c] bg-[#1e2332] px-2 py-1 text-[10px]"
                    >
                      <span className="truncate font-mono text-[#b9c4e2]">
                        {edge.source} → {edge.target}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDisconnectEdge(edge.id)}
                        title="Disconnect edge"
                        className="ml-2 rounded p-0.5 text-[#8a94b3] hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Unlink className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-md border border-dashed border-[#323952] p-4 text-center text-xs text-[#8892b0]">
              Click any node on the graph canvas to inspect its parameters, drop local images, or manage wire connections.
            </div>
          )
        ) : (
          <div className="space-y-2">
            {chains.map((chain) => {
              const isCurrent = chain.id === activeChain.id;
              return (
                <div
                  key={chain.id}
                  className={`rounded-md border p-2.5 transition-colors ${
                    isCurrent
                      ? 'border-[#8b5cf6] bg-[#241f3a]'
                      : 'border-[#2d344c] bg-[#1f2433] hover:border-[#434d70]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectChain(chain.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="truncate text-xs font-semibold text-white">
                        {chain.name}
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[10px] text-[#95a0be]">
                        {chain.description}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2 font-mono text-[10px] text-[#67e8f9]">
                        <span>{chain.nodes.length} nodes</span>
                        <span>·</span>
                        <span>{chain.edges.length} edges</span>
                      </div>
                    </button>
                    {chains.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Delete chain ${chain.name}`}
                        onClick={() => onDeleteChain(chain.id)}
                        className="rounded p-1 text-[#7e88a6] hover:bg-rose-500/20 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
