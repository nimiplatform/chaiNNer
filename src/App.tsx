import {
  Download,
  Play,
  Plus,
  Sparkles,
  Upload,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiArchitectDrawer } from './components/AiArchitectDrawer';
import { BrandLogo } from './components/BrandLogo';
import { NodeGraphCanvas } from './components/NodeGraphCanvas';
import { NodePalette } from './components/NodePalette';
import { PreviewInspector } from './components/PreviewInspector';
import { autoLayoutNodes, executePipeline, wouldCreateCycle } from './core/pipeline';
import { loadFileToImageBuffer } from './core/samples';
import {
  exportChainToChnJson,
  importChainFromChnJson,
  loadWorkspace,
  saveWorkspace,
} from './core/storage';
import {
  createEdgeId,
  createNodeId,
  NODE_DEFINITIONS,
  type ChainGraph,
  type ChainNode,
  type ChainWorkspace,
  type ImageBuffer,
  type NodeParamValue,
  type NodeType,
} from './core/types';
import { attachChainsProvider } from './nimi/chains-provider';
import { startPassiveNimiLifecycleObserver } from './nimi/runtime';

export default function App() {
  const [workspace, setWorkspace] = useState<ChainWorkspace>(() => loadWorkspace());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => {
    const initial = loadWorkspace();
    const active = initial.chains.find((c) => c.id === initial.activeChainId) ?? initial.chains[0];
    return active?.nodes[0]?.id ?? null;
  });
  const [customImages, setCustomImages] = useState<Record<string, ImageBuffer>>({});
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [cycleError, setCycleError] = useState('');
  const [ioNotice, setIoNotice] = useState('');
  const [runNonce, setRunNonce] = useState(0);

  const importFileRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<ChainWorkspace>(workspace);
  workspaceRef.current = workspace;

  // Persist workspace to localStorage whenever chains or active selection change
  useEffect(() => {
    saveWorkspace(workspace);
  }, [workspace]);

  // Passive Nimi v2 lifecycle observer + cross-app chains.v1 provider (zero intrusive UI)
  useEffect(() => {
    const stopLifecycle = startPassiveNimiLifecycleObserver({
      // Local chains, nodes, images, and settings are ALWAYS retained across transient disconnects.
    });
    const stopProvider = attachChainsProvider({
      readWorkspace: () => workspaceRef.current,
    });
    return () => {
      stopLifecycle();
      stopProvider();
    };
  }, []);

  const activeChain = useMemo(
    () => workspace.chains.find((c) => c.id === workspace.activeChainId) ?? workspace.chains[0],
    [workspace.activeChainId, workspace.chains],
  );

  // Execute the real pixel pipeline whenever the active chain or uploaded images change
  const execution = useMemo(() => {
    // runNonce triggers explicit re-runs when autoRun is toggled off or user clicks Run
    void runNonce;
    return executePipeline(activeChain, customImages);
  }, [activeChain, customImages, runNonce]);

  const selectedNode = useMemo(
    () => activeChain.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [activeChain.nodes, selectedNodeId],
  );

  const updateActiveChain = useCallback((updater: (chain: ChainGraph) => ChainGraph) => {
    const now = new Date().toISOString();
    setWorkspace((prev) => ({
      ...prev,
      chains: prev.chains.map((chain) =>
        chain.id === prev.activeChainId ? { ...updater(chain), updatedAt: now } : chain,
      ),
    }));
  }, []);

  const handleSelectChain = useCallback(
    (chainId: string) => {
      setWorkspace((prev) => {
        const target = prev.chains.find((c) => c.id === chainId);
        if (!target) return prev;
        setSelectedNodeId(target.nodes[0]?.id ?? null);
        return { ...prev, activeChainId: target.id };
      });
      setCycleError('');
    },
    [],
  );

  const handleNewBlankChain = useCallback(() => {
    const now = new Date().toISOString();
    const loadId = createNodeId('load');
    const previewId = createNodeId('prev');
    const newChain: ChainGraph = {
      id: createNodeId('chn'),
      name: `Custom Chain ${workspaceRef.current.chains.length + 1}`,
      description: 'Fresh local node-graph image processing chain.',
      createdAt: now,
      updatedAt: now,
      nodes: [
        {
          id: loadId,
          type: 'load_image',
          label: 'Load Image',
          x: 60,
          y: 120,
          params: { ...NODE_DEFINITIONS.load_image.defaultParams },
        },
        {
          id: previewId,
          type: 'preview_output',
          label: 'Live Preview Split',
          x: 360,
          y: 120,
          params: { ...NODE_DEFINITIONS.preview_output.defaultParams },
        },
      ],
      edges: [
        {
          id: createEdgeId(loadId, 'image', previewId, 'image'),
          source: loadId,
          sourcePort: 'image',
          target: previewId,
          targetPort: 'image',
        },
      ],
    };
    setWorkspace((prev) => ({
      ...prev,
      activeChainId: newChain.id,
      chains: [...prev.chains, newChain],
    }));
    setSelectedNodeId(loadId);
    setCycleError('');
  }, []);

  const handleDeleteChain = useCallback((chainId: string) => {
    setWorkspace((prev) => {
      if (prev.chains.length <= 1) return prev;
      const remaining = prev.chains.filter((c) => c.id !== chainId);
      const nextActive =
        prev.activeChainId === chainId ? remaining[0].id : prev.activeChainId;
      const nextChain = remaining.find((c) => c.id === nextActive) ?? remaining[0];
      setSelectedNodeId(nextChain.nodes[0]?.id ?? null);
      return {
        ...prev,
        activeChainId: nextActive,
        chains: remaining,
      };
    });
  }, []);

  const handleAddNode = useCallback(
    (type: NodeType) => {
      const def = NODE_DEFINITIONS[type];
      const newId = createNodeId(type.split('_')[0]);
      setCycleError('');
      updateActiveChain((chain) => {
        const anchor =
          chain.nodes.find((n) => n.id === selectedNodeId) ??
          chain.nodes[chain.nodes.length - 1];
        const x = anchor ? anchor.x + 260 : 60;
        const y = anchor ? anchor.y + 24 : 110;
        const newNode: ChainNode = {
          id: newId,
          type,
          label: def.shortTitle,
          x,
          y,
          params: { ...def.defaultParams },
        };

        const nextNodes = [...chain.nodes, newNode];
        let nextEdges = chain.edges;

        // Auto-wire from selected node's output if compatible and acyclic
        if (anchor && def.inputs.length > 0) {
          const anchorDef = NODE_DEFINITIONS[anchor.type];
          if (anchorDef.outputs.length > 0) {
            const srcPort = anchorDef.outputs[0].id;
            const tgtPort = def.inputs[0].id;
            if (!wouldCreateCycle(nextNodes, nextEdges, anchor.id, newId)) {
              nextEdges = [
                ...nextEdges,
                {
                  id: createEdgeId(anchor.id, srcPort, newId, tgtPort),
                  source: anchor.id,
                  sourcePort: srcPort,
                  target: newId,
                  targetPort: tgtPort,
                },
              ];
            }
          }
        }

        return { ...chain, nodes: nextNodes, edges: nextEdges };
      });
      setSelectedNodeId(newId);
    },
    [selectedNodeId, updateActiveChain],
  );

  const handleMoveNode = useCallback(
    (nodeId: string, x: number, y: number) => {
      updateActiveChain((chain) => ({
        ...chain,
        nodes: chain.nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n)),
      }));
    },
    [updateActiveChain],
  );

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      setCycleError('');
      updateActiveChain((chain) => ({
        ...chain,
        nodes: chain.nodes.filter((n) => n.id !== nodeId),
        edges: chain.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      }));
      setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    },
    [updateActiveChain],
  );

  const handleUpdateParam = useCallback(
    (nodeId: string, key: string, value: NodeParamValue) => {
      updateActiveChain((chain) => ({
        ...chain,
        nodes: chain.nodes.map((n) =>
          n.id === nodeId ? { ...n, params: { ...n.params, [key]: value } } : n,
        ),
      }));
    },
    [updateActiveChain],
  );

  const handleUpdateNodeLabel = useCallback(
    (nodeId: string, label: string) => {
      updateActiveChain((chain) => ({
        ...chain,
        nodes: chain.nodes.map((n) => (n.id === nodeId ? { ...n, label } : n)),
      }));
    },
    [updateActiveChain],
  );

  const handleConnectPorts = useCallback(
    (sourceNodeId: string, sourcePort: string, targetNodeId: string, targetPort: string) => {
      setCycleError('');
      updateActiveChain((chain) => {
        // Remove any prior wire occupying the target input port before checking cycles
        const filtered = chain.edges.filter(
          (e) => !(e.target === targetNodeId && e.targetPort === targetPort),
        );
        if (wouldCreateCycle(chain.nodes, filtered, sourceNodeId, targetNodeId)) {
          setCycleError('Connection blocked: would create a cycle in the DAG pipeline.');
          return chain;
        }
        return {
          ...chain,
          edges: [
            ...filtered,
            {
              id: createEdgeId(sourceNodeId, sourcePort, targetNodeId, targetPort),
              source: sourceNodeId,
              sourcePort,
              target: targetNodeId,
              targetPort,
            },
          ],
        };
      });
    },
    [updateActiveChain],
  );

  const handleDisconnectEdge = useCallback(
    (edgeId: string) => {
      setCycleError('');
      updateActiveChain((chain) => ({
        ...chain,
        edges: chain.edges.filter((e) => e.id !== edgeId),
      }));
    },
    [updateActiveChain],
  );

  const handleAutoLayout = useCallback(() => {
    updateActiveChain((chain) => ({
      ...chain,
      nodes: autoLayoutNodes(chain.nodes, chain.edges),
    }));
  }, [updateActiveChain]);

  const handleUploadCustomImage = useCallback(
    async (nodeId: string, file: File) => {
      const buffer = await loadFileToImageBuffer(file, 512);
      setCustomImages((prev) => ({ ...prev, [nodeId]: buffer, __default: buffer }));
      updateActiveChain((chain) => ({
        ...chain,
        nodes: chain.nodes.map((n) =>
          n.id === nodeId
            ? { ...n, params: { ...n.params, source: 'custom', customName: file.name } }
            : n,
        ),
      }));
    },
    [updateActiveChain],
  );

  const handleExportChnJson = () => {
    const json = exportChainToChnJson(activeChain);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = activeChain.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'chainner-pipeline';
    a.href = url;
    a.download = `${slug}.chn.json`;
    a.click();
    URL.revokeObjectURL(url);
    setIoNotice(`Exported ${slug}.chn.json`);
  };

  const handleImportChnFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    const res = importChainFromChnJson(text);
    if (!res.ok) {
      setCycleError(res.error);
      return;
    }
    setCycleError('');
    setWorkspace((prev) => ({
      ...prev,
      activeChainId: res.chain.id,
      chains: [...prev.chains, res.chain],
    }));
    setSelectedNodeId(res.chain.nodes[0]?.id ?? null);
    setIoNotice(`Imported "${res.chain.name}"`);
  };

  const handleApplyAiChain = useCallback((chain: ChainGraph) => {
    setCycleError('');
    setWorkspace((prev) => ({
      ...prev,
      activeChainId: chain.id,
      chains: [...prev.chains, chain],
    }));
    setSelectedNodeId(chain.nodes[0]?.id ?? null);
    setRunNonce((n) => n + 1);
  }, []);

  return (
    <div className="flex h-full w-full flex-col bg-[#11131b] text-[#e8ecf8]">
      {/* Clean chaiNNer Studio Top Header — Zero Nimi status bars/badges/login cards */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#2a3046] bg-[#161a25] px-3">
        {/* Brand + Chain Selector */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex items-center gap-2">
            <BrandLogo size={26} />
            <span className="text-sm font-bold tracking-tight text-white">
              chai<span className="text-[#a78bfa]">NN</span>
              <span className="text-[#22d3ee]">er</span>
            </span>
          </div>

          <div className="h-5 w-px bg-[#2d344c]" />

          <select
            aria-label="Active Chain"
            value={activeChain.id}
            onChange={(e) => handleSelectChain(e.target.value)}
            className="max-w-[240px] truncate rounded-md border border-[#343c57] bg-[#1e2332] px-2.5 py-1 text-xs font-medium text-[#eef2ff] focus:border-[#8b5cf6] focus:outline-none"
          >
            {workspace.chains.map((chain) => (
              <option key={chain.id} value={chain.id}>
                {chain.name}
              </option>
            ))}
          </select>

          <span
            data-testid="chn-chain-count"
            title="Saved chains count"
            className="rounded border border-[#323a54] bg-[#1d2231] px-2 py-0.5 font-mono text-[11px] text-[#a5b0cc]"
          >
            {workspace.chains.length} {workspace.chains.length === 1 ? 'chain' : 'chains'}
          </span>

          <button
            type="button"
            onClick={handleNewBlankChain}
            title="Create new blank chain"
            className="flex items-center gap-1 rounded border border-[#343c57] bg-[#1e2332] px-2 py-1 text-[11px] font-medium text-[#cbd4ec] hover:bg-[#282f44] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5 text-[#22d3ee]" />
            New
          </button>
        </div>

        {/* Center Execution Controls & Live Timing */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRunNonce((n) => n + 1)}
            title="Execute node pipeline"
            className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1 text-xs font-semibold text-white shadow-sm hover:bg-emerald-500"
          >
            <Play className="h-3 w-3 fill-current" />
            Run
          </button>

          <div className="hidden items-center gap-2 rounded-md border border-[#2d344c] bg-[#131620] px-2.5 py-1 font-mono text-[11px] md:flex">
            <Zap className="h-3 w-3 text-[#22d3ee]" />
            <span className="text-[#dce3f8]">{execution.totalMs.toFixed(1)} ms</span>
            <span className="text-[#4b5575]">|</span>
            <span className="text-[#9ca7c4]">
              {execution.finalImage
                ? `${execution.finalImage.width}×${execution.finalImage.height}`
                : 'Idle'}
            </span>
          </div>
        </div>

        {/* Right Actions: .chn.json Portability & On-Demand AI Architect */}
        <div className="flex items-center gap-1.5">
          {ioNotice && (
            <span className="hidden text-[11px] text-emerald-300 lg:inline">{ioNotice}</span>
          )}

          <input
            ref={importFileRef}
            type="file"
            accept=".json,.chn.json,application/json"
            className="hidden"
            onChange={(e) => {
              void handleImportChnFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => importFileRef.current?.click()}
            title="Import .chn.json chain"
            className="flex items-center gap-1 rounded border border-[#343c57] bg-[#1e2332] px-2 py-1 text-[11px] font-medium text-[#cbd4ec] hover:bg-[#282f44] hover:text-white"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Import .chn</span>
          </button>

          <button
            type="button"
            onClick={handleExportChnJson}
            title="Export .chn.json chain"
            className="flex items-center gap-1 rounded border border-[#343c57] bg-[#1e2332] px-2 py-1 text-[11px] font-medium text-[#cbd4ec] hover:bg-[#282f44] hover:text-white"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Export .chn</span>
          </button>

          <button
            type="button"
            data-testid="chn-open-ai-btn"
            onClick={() => setAiDrawerOpen((prev) => !prev)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
              aiDrawerOpen
                ? 'border-[#8b5cf6] bg-[#3b296d] text-white'
                : 'border-[#4c3d82] bg-[#241d40] text-[#d8c7ff] hover:border-[#8b5cf6] hover:bg-[#31255c] hover:text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 text-[#67e8f9]" />
            AI Architect
          </button>
        </div>
      </header>

      {/* Main 3-Column Node Studio Workspace */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        <NodePalette onAddNode={handleAddNode} />

        <NodeGraphCanvas
          nodes={activeChain.nodes}
          edges={activeChain.edges}
          selectedNodeId={selectedNodeId}
          metrics={execution.metrics}
          cycleError={cycleError || (!execution.ok ? execution.error : undefined)}
          onSelectNode={setSelectedNodeId}
          onMoveNode={handleMoveNode}
          onDeleteNode={handleDeleteNode}
          onUpdateParam={handleUpdateParam}
          onConnectPorts={handleConnectPorts}
          onDisconnectEdge={handleDisconnectEdge}
          onAutoLayout={handleAutoLayout}
        />

        <PreviewInspector
          activeChain={activeChain}
          chains={workspace.chains}
          execution={execution}
          selectedNode={selectedNode}
          onUpdateParam={handleUpdateParam}
          onUpdateNodeLabel={handleUpdateNodeLabel}
          onUploadCustomImage={handleUploadCustomImage}
          onDisconnectEdge={handleDisconnectEdge}
          onSelectChain={handleSelectChain}
          onDeleteChain={handleDeleteChain}
        />
      </main>

      {/* On-Demand AI Pipeline Architect Drawer (mounts <nimi-model-pill> ONLY here) */}
      <AiArchitectDrawer
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        onApplyChain={handleApplyAiChain}
      />
    </div>
  );
}
