import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Play,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { NODE_DEFINITIONS, type ChainGraph } from '../core/types';
import {
  materializeArchitectChain,
  QUICK_ARCHITECT_PROMPTS,
  SAMPLE_ARCHITECT_PROMPT,
  SLOT_PIPELINE_ARCHITECT,
  streamGeneratePipelineChain,
  type GeneratedChainSpec,
} from '../nimi/architect';

export interface AiArchitectDrawerProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onApplyChain: (chain: ChainGraph) => void;
}

export function AiArchitectDrawer({
  open,
  onClose,
  onApplyChain,
}: AiArchitectDrawerProps) {
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [rawStream, setRawStream] = useState('');
  const [spec, setSpec] = useState<GeneratedChainSpec | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [appliedNotice, setAppliedNotice] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.activeElement?.tagName.toUpperCase() === 'NIMI-SHELL') return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  if (!open) return null;

  const stopActive = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const handleGenerate = async () => {
    if (!goal.trim()) {
      setErrorMessage(
        'Please describe the image restoration or processing pipeline you want to design.',
      );
      return;
    }

    stopActive();
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setErrorMessage('');
    setAppliedNotice('');
    setRawStream('');
    setSpec(null);

    const outcome = await streamGeneratePipelineChain({
      prompt: goal,
      signal: controller.signal,
      onDelta: (_delta, accumulated) => setRawStream(accumulated),
    });

    if (abortRef.current === controller) abortRef.current = null;
    setBusy(false);

    if (outcome.status === 'connection-required' || outcome.status === 'cancelled') {
      return;
    }
    if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
      return;
    }

    setSpec(outcome.spec);
  };

  const handleApply = () => {
    if (!spec) return;
    const chain = materializeArchitectChain(spec);
    onApplyChain(chain);
    setAppliedNotice(`Loaded "${chain.name}" (${chain.nodes.length} nodes) & ran live on canvas.`);
  };

  const orderedNodes = spec
    ? spec.executionOrder
        .map((id) => spec.nodes.find((n) => n.id === id))
        .filter((n): n is NonNullable<typeof n> => Boolean(n))
    : [];

  return (
    <div
      data-testid="chn-ai-drawer"
      role="dialog"
      aria-label="AI Pipeline Architect"
      className="fixed inset-y-0 right-0 z-40 flex w-full max-w-[448px] flex-col border-l border-[#38405c] bg-[#1a1e2b] text-[#e8ecf8] shadow-[0_0_48px_rgba(0,0,0,0.68)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#2d344c] bg-[#202536] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-gradient-to-br from-[#8b5cf6]/30 to-[#22d3ee]/25 text-[#67e8f9]">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-white">
              AI Pipeline Architect
            </h2>
            <p className="text-[11px] text-[#95a0be]">
              On-demand DAG image restoration &amp; grading chain builder
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close AI Pipeline Architect"
          className="rounded p-1.5 text-[#95a0be] hover:bg-[#2f364f] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Model slot pill — mounted EXCLUSIVELY inside this on-demand AI drawer */}
      <div className="flex items-center justify-between border-b border-[#272d42] bg-[#151823] px-4 py-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-[#8a94b3]">
          Model Slot
        </span>
        <nimi-model-pill slot-id={SLOT_PIPELINE_ARCHITECT}></nimi-model-pill>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {errorMessage && (
          <div
            data-testid="chn-ai-error"
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="chn-ai-goal-input" className="text-xs font-medium text-[#cfd7ee]">
              Image restoration or processing goal
            </label>
            <button
              type="button"
              data-testid="chn-ai-sample-btn"
              onClick={() => {
                setGoal(SAMPLE_ARCHITECT_PROMPT);
                setErrorMessage('');
              }}
              className="rounded border border-[#434c6e] bg-[#242a3d] px-2 py-0.5 text-[11px] font-medium text-[#67e8f9] hover:bg-[#2f3750]"
            >
              Load Sample
            </button>
          </div>

          <textarea
            id="chn-ai-goal-input"
            data-testid="chn-ai-input"
            rows={4}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder={SAMPLE_ARCHITECT_PROMPT}
            className="w-full rounded-md border border-[#353d59] bg-[#12151f] p-2.5 text-xs text-[#e8ecf8] placeholder-[#68728f] focus:border-[#8b5cf6] focus:outline-none"
          />

          <div className="flex flex-wrap gap-1.5">
            {QUICK_ARCHITECT_PROMPTS.slice(1).map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => {
                  setGoal(idea);
                  setErrorMessage('');
                }}
                className="rounded bg-[#23293c] px-2 py-1 text-[10px] text-[#a5b0cc] hover:bg-[#2f3750] hover:text-white"
              >
                {idea.slice(0, 38)}…
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="chn-ai-generate-btn"
            disabled={busy}
            onClick={() => void handleGenerate()}
            className="flex flex-1 items-center justify-center gap-2 rounded-md bg-gradient-to-r from-[#7c3aed] to-[#0891b2] px-3 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-95 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {busy ? 'Designing Node Graph…' : 'Generate Node Pipeline'}
          </button>
          {busy && (
            <button
              type="button"
              onClick={stopActive}
              className="flex items-center gap-1 rounded-md border border-rose-500/50 bg-rose-950/60 px-3 py-2 text-xs font-medium text-rose-200 hover:bg-rose-900/70"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          )}
        </div>

        {busy && rawStream && (
          <div className="rounded-md border border-[#313850] bg-[#12151f] p-2.5">
            <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-[#8a94b3]">
              Streaming pipeline JSON…
            </div>
            <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[10px] text-[#a5b0cc]">
              {rawStream}
            </pre>
          </div>
        )}

        {spec && (
          <div className="space-y-3 rounded-lg border border-[#3c4564] bg-[#141723] p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-white">{spec.chainName}</div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#9aa5c4]">
                  {spec.explanation}
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                <CheckCircle2 className="h-3 w-3" />
                DAG OK
              </span>
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#848fad]">
                Topological Pipeline ({spec.nodes.length} nodes · {spec.edges.length} edges)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {orderedNodes.map((node, idx) => {
                  const def = NODE_DEFINITIONS[node.type];
                  return (
                    <div key={node.id} className="flex items-center gap-1.5">
                      <span
                        className="inline-flex items-center gap-1 rounded border border-[#353d59] bg-[#202638] px-2 py-0.5 text-[10px] font-medium text-[#e4eaf8]"
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: def.accent }}
                        />
                        {node.label}
                      </span>
                      {idx < orderedNodes.length - 1 && (
                        <ArrowRight className="h-3 w-3 text-[#6c7694]" />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              data-testid="chn-ai-apply-btn"
              onClick={handleApply}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Load &amp; Run Chain on Canvas
            </button>

            {appliedNotice && (
              <div className="rounded border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1.5 text-[11px] text-emerald-200">
                {appliedNotice}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer note */}
      <div className="border-t border-[#272d42] bg-[#141722] px-4 py-2 text-[10px] text-[#7c86a3]">
        AI-generated pipelines are validated locally for DAG acyclicity and execute directly on client-side pixel buffers.
      </div>
    </div>
  );
}
