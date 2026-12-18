import {
  ChevronDown,
  ChevronRight,
  Contrast,
  Crop,
  Download,
  Eye,
  Grid2x2,
  ImagePlus,
  Layers,
  Palette,
  Plus,
  Search,
  Sparkles,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  CATEGORY_META,
  NODE_DEFINITIONS,
  NODE_TYPE_LIST,
  type NodeCategory,
  type NodeType,
} from '../core/types';

export interface NodePaletteProps {
  readonly onAddNode: (type: NodeType) => void;
}

const CATEGORY_ORDER: readonly NodeCategory[] = [
  'input',
  'restoration',
  'color',
  'geometry',
  'output',
];

function NodeTypeIcon({ type }: { readonly type: NodeType }) {
  const cls = 'h-3.5 w-3.5 shrink-0';
  switch (type) {
    case 'load_image':
      return <ImagePlus className={cls} />;
    case 'upscale_2x':
      return <ZoomIn className={cls} />;
    case 'unsharp_mask':
      return <Sparkles className={cls} />;
    case 'denoise':
      return <Wand2 className={cls} />;
    case 'color_levels':
      return <Contrast className={cls} />;
    case 'color_quantize':
      return <Grid2x2 className={cls} />;
    case 'grayscale_duotone':
      return <Palette className={cls} />;
    case 'crop_resize':
      return <Crop className={cls} />;
    case 'blend_composite':
      return <Layers className={cls} />;
    case 'preview_output':
      return <Eye className={cls} />;
    case 'export_output':
      return <Download className={cls} />;
  }
}

export function NodePalette({ onAddNode }: NodePaletteProps) {
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CATEGORY_ORDER.map((category) => {
      const items = NODE_TYPE_LIST.map((t) => NODE_DEFINITIONS[t]).filter((def) => {
        if (def.category !== category) return false;
        if (!q) return true;
        return `${def.title} ${def.shortTitle} ${def.description} ${def.type}`
          .toLowerCase()
          .includes(q);
      });
      return { category, meta: CATEGORY_META[category], items };
    }).filter((group) => group.items.length > 0);
  }, [query]);

  return (
    <aside
      aria-label="Node Palette"
      className="flex w-[244px] shrink-0 flex-col border-r border-[#2b3146] bg-[#181c28]"
    >
      <div className="border-b border-[#272c40] px-3 py-2.5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#98a3bf]">
            Nodes
          </span>
          <span className="rounded bg-[#252b3d] px-1.5 py-0.5 font-mono text-[10px] text-[#7dd3fc]">
            {NODE_TYPE_LIST.length} ops
          </span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#6d7691]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search nodes…"
            aria-label="Search nodes"
            className="w-full rounded-md border border-[#313850] bg-[#12151f] py-1.5 pl-8 pr-2.5 text-xs text-[#e8ecf8] placeholder-[#68718d] focus:border-[#8b5cf6] focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-2.5">
        {grouped.map(({ category, meta, items }) => {
          const isCollapsed = collapsed[category] === true;
          return (
            <div key={category} className="space-y-1">
              <button
                type="button"
                onClick={() =>
                  setCollapsed((prev) => ({ ...prev, [category]: !prev[category] }))
                }
                className="flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[11px] font-semibold uppercase tracking-wider text-[#a7b1cb] hover:bg-[#222738]"
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-[#79839f]" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-[#79839f]" />
                )}
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: meta.accent }}
                />
                <span className="flex-1 truncate">{meta.label}</span>
              </button>

              {!isCollapsed && (
                <div className="space-y-1 pl-1">
                  {items.map((def) => (
                    <button
                      key={def.type}
                      type="button"
                      onClick={() => onAddNode(def.type)}
                      title={def.description}
                      className="group flex w-full items-center gap-2 rounded-md border border-[#2c334a] bg-[#202534] px-2.5 py-1.5 text-left transition-colors hover:border-[#4b557a] hover:bg-[#272d40]"
                    >
                      <span
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded"
                        style={{
                          backgroundColor: `${def.accent}22`,
                          color: def.accent,
                        }}
                      >
                        <NodeTypeIcon type={def.type} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-semibold text-[#e6eaf6]">
                          {def.title}
                        </div>
                        <div className="truncate text-[10px] text-[#838da8]">
                          {def.inputs.length} in → {def.outputs.length} out
                        </div>
                      </div>
                      <Plus className="h-3.5 w-3.5 shrink-0 text-[#6e7896] opacity-70 group-hover:text-[#67e8f9] group-hover:opacity-100" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {grouped.length === 0 && (
          <div className="rounded-md border border-dashed border-[#343b54] p-4 text-center text-xs text-[#7d87a4]">
            No matching nodes for &ldquo;{query}&rdquo;.
          </div>
        )}
      </div>

      <div className="border-t border-[#272c40] bg-[#141722] px-3 py-2 text-[10px] leading-relaxed text-[#7c86a3]">
        Click a node to add it. Wire ports by clicking an <span className="text-[#67e8f9]">output</span> dot then an <span className="text-[#c084fc]">input</span> dot.
      </div>
    </aside>
  );
}
