import './architect-overlay.css';
import {
  attachChaiNNerScopeLifecycle,
  type NimiShellLifecycleTarget,
} from './shell-bootstrap';
import {
  extractValidatedChnSaveData,
  PIPELINE_ARCHITECT_SLOT_ID,
  runPipelineArchitectStream,
  type BackendNodeSchemaSummary,
  type GeneratedChnSaveData,
} from './pipeline-architect';

let mounted = false;

export function mountPipelineArchitectOverlay(): () => void {
  if (mounted || typeof document === 'undefined') {
    return () => undefined;
  }
  mounted = true;

  const container = document.createElement('div');
  container.id = 'nimi-chainner-architect-root';
  container.innerHTML = `
    <button type="button" class="chn-nimi-trigger" id="chn-ai-trigger" aria-expanded="false">
      AI Pipeline Architect
    </button>
    <aside class="chn-nimi-drawer hidden" id="chn-ai-drawer" aria-label="AI Pipeline Architect">
      <div class="chn-nimi-header">
        <span class="chn-nimi-title">AI Pipeline Architect</span>
        <div class="chn-nimi-row">
          <button type="button" class="chn-nimi-btn" id="chn-open-dir">Chains Folder</button>
          <button type="button" class="chn-nimi-btn" id="chn-ai-close">Close</button>
        </div>
      </div>
      <div class="chn-nimi-body">
        <div class="chn-nimi-row">
          <nimi-model-pill slot-id="${PIPELINE_ARCHITECT_SLOT_ID}"></nimi-model-pill>
        </div>
        <div class="chn-nimi-notice">
          AI-generated pipelines are validated against live chaiNNer backend node schemas and loaded as editable native .chn chains. Your local files and chains remain on this device.
        </div>
        <textarea
          id="chn-ai-prompt"
          class="chn-nimi-textarea"
          placeholder="Describe an image processing workflow (e.g., load PNG, upscale 2x with Lanczos, apply subtle unsharp mask, save PNG)…"
        ></textarea>
        <div class="chn-nimi-row">
          <button type="button" class="chn-nimi-btn chn-nimi-btn-primary" id="chn-ai-run">Design Chain</button>
          <button type="button" class="chn-nimi-btn" id="chn-ai-stop" disabled>Stop</button>
          <button type="button" class="chn-nimi-btn" id="chn-ai-load" disabled>Save &amp; Open .chn</button>
        </div>
        <div id="chn-ai-error" class="chn-nimi-error"></div>
        <div id="chn-ai-output" class="chn-nimi-output">Ready. Click Design Chain to generate a real chaiNNer .chn node graph on demand.</div>
      </div>
    </aside>
  `;
  document.body.appendChild(container);

  const triggerBtn = container.querySelector<HTMLButtonElement>('#chn-ai-trigger')!;
  const drawerEl = container.querySelector<HTMLElement>('#chn-ai-drawer')!;
  const closeBtn = container.querySelector<HTMLButtonElement>('#chn-ai-close')!;
  const openDirBtn = container.querySelector<HTMLButtonElement>('#chn-open-dir')!;
  const promptEl = container.querySelector<HTMLTextAreaElement>('#chn-ai-prompt')!;
  const runBtn = container.querySelector<HTMLButtonElement>('#chn-ai-run')!;
  const stopBtn = container.querySelector<HTMLButtonElement>('#chn-ai-stop')!;
  const loadBtn = container.querySelector<HTMLButtonElement>('#chn-ai-load')!;
  const errorEl = container.querySelector<HTMLDivElement>('#chn-ai-error')!;
  const outputEl = container.querySelector<HTMLDivElement>('#chn-ai-output')!;
  const shellEl = document.querySelector<HTMLElement>('nimi-shell') as NimiShellLifecycleTarget | null;

  let activeAbort: AbortController | null = null;
  let lastGenerated: GeneratedChnSaveData | null = null;

  const stopGeneration = (): void => {
    if (activeAbort) {
      activeAbort.abort();
      activeAbort = null;
    }
    runBtn.disabled = false;
    stopBtn.disabled = true;
  };

  const lifecycle = attachChaiNNerScopeLifecycle(shellEl, {
    onConnected: () => {
      errorEl.textContent = '';
    },
    onTransientDisconnect: () => {
      stopGeneration();
    },
    onAccountRevoked: () => {
      stopGeneration();
      lastGenerated = null;
      loadBtn.disabled = true;
      errorEl.textContent = '';
      outputEl.textContent = 'Nimi session ended. Account-scoped AI output was cleared; your local chaiNNer canvas and .chn files remain intact.';
    },
  });

  triggerBtn.addEventListener('click', () => {
    const nextHidden = !drawerEl.classList.contains('hidden');
    drawerEl.classList.toggle('hidden', nextHidden);
    triggerBtn.setAttribute('aria-expanded', String(!nextHidden));
  });
  closeBtn.addEventListener('click', () => {
    drawerEl.classList.add('hidden');
    triggerBtn.setAttribute('aria-expanded', 'false');
  });
  openDirBtn.addEventListener('click', () => {
    void fetch('/api/nimi-chainner/open-chains-dir', { method: 'POST' }).catch(() => undefined);
  });
  stopBtn.addEventListener('click', () => {
    stopGeneration();
  });

  runBtn.addEventListener('click', async () => {
    const prompt = promptEl.value.trim();
    if (!prompt) {
      errorEl.textContent = 'Enter a workflow description first.';
      return;
    }
    stopGeneration();
    errorEl.textContent = '';
    lastGenerated = null;
    loadBtn.disabled = true;
    runBtn.disabled = true;
    stopBtn.disabled = false;

    const runEpoch = lifecycle.getAccountEpoch();
    const controller = new AbortController();
    activeAbort = controller;

    try {
      const schemaRes = await fetch('/api/nimi-chainner/node-schemas', { signal: controller.signal });
      const schemaBody = (await schemaRes.json()) as { ok?: boolean; nodes?: BackendNodeSchemaSummary[]; error?: string };
      if (!schemaRes.ok || !schemaBody.ok || !Array.isArray(schemaBody.nodes)) {
        throw new Error(schemaBody.error || 'Failed to read live chaiNNer backend node schemas.');
      }
      if (runEpoch !== lifecycle.getAccountEpoch()) return;

      const schemas = schemaBody.nodes;
      const validIds = new Set(schemas.map((s) => s.schemaId));
      outputEl.textContent = 'Designing node graph…';

      const result = await runPipelineArchitectStream({
        userPrompt: prompt,
        schemas,
        signal: controller.signal,
        onDelta: (text) => {
          if (runEpoch !== lifecycle.getAccountEpoch()) return;
          outputEl.textContent = text;
        },
      });

      if (runEpoch !== lifecycle.getAccountEpoch()) return;

      if (result.status === 'completed') {
        outputEl.textContent = result.text || '(Empty AI response)';
        lastGenerated = extractValidatedChnSaveData(result.text, validIds);
        loadBtn.disabled = lastGenerated === null;
      } else if (result.status === 'connection-required') {
        outputEl.textContent = 'Open Nimi Center to connect your Nimi Runtime before running AI Pipeline Architect.';
      } else if (result.status === 'canceled') {
        outputEl.textContent = result.text || 'Generation canceled.';
      } else {
        errorEl.textContent = result.message;
      }
    } catch (error) {
      if (!controller.signal.aborted && runEpoch === lifecycle.getAccountEpoch()) {
        errorEl.textContent = error instanceof Error ? error.message : 'AI generation failed.';
      }
    } finally {
      if (activeAbort === controller) activeAbort = null;
      runBtn.disabled = false;
      stopBtn.disabled = true;
    }
  });

  loadBtn.addEventListener('click', async () => {
    if (!lastGenerated) return;
    loadBtn.disabled = true;
    errorEl.textContent = '';
    try {
      const filename = `ai-pipeline-${Date.now()}.chn`;
      const res = await fetch('/api/nimi-chainner/chains/save-and-open', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: filename, saveData: lastGenerated }),
      });
      const body = (await res.json()) as { ok?: boolean; relativePath?: string; error?: string };
      if (!res.ok || !body.ok) {
        throw new Error(body.error || 'Failed saving generated .chn file.');
      }
      outputEl.textContent += `\n\nSaved and opened in editor: ${body.relativePath ?? filename}`;
    } catch (error) {
      errorEl.textContent = error instanceof Error ? error.message : 'Failed to save chain.';
      loadBtn.disabled = false;
    }
  });

  return () => {
    mounted = false;
    stopGeneration();
    lifecycle.dispose();
    container.remove();
  };
}
