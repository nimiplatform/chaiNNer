// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  attachChaiNNerScopeLifecycle,
  type NimiShellLifecycleTarget,
  type NimiShellSnapshotLike,
} from '../../src/nimi/shell-bootstrap.js';
import { extractValidatedChnSaveData } from '../../src/nimi/pipeline-architect.js';
import { shouldAuthorizeElectronProxyRequest } from '../../src-electron/chainner-proxy.js';

class MockShellElement extends EventTarget implements NimiShellLifecycleTarget {
  snapshot: NimiShellSnapshotLike | null = null;
}

describe('chaiNNer App Shell 0.28.0 lifecycle, DAG validator, and proxy security', () => {
  it('never treats guest view === null as revocation', () => {
    const shell = new MockShellElement();
    shell.snapshot = { revoked: false, view: null };
    const onRevoked = vi.fn();
    const ctrl = attachChaiNNerScopeLifecycle(shell, { onAccountRevoked: onRevoked });
    expect(ctrl.getAccountEpoch()).toBe(0);
    expect(ctrl.getCurrentViewKey()).toBeNull();
    expect(onRevoked).not.toHaveBeenCalled();
    ctrl.dispose();
  });

  it('keeps accountEpoch stable across same-view transient disconnect and increments on view switch or revocation', () => {
    const shell = new MockShellElement();
    shell.snapshot = { revoked: false, view: { viewKey: 'view-one' } };
    const onRevoked = vi.fn();
    const onTransient = vi.fn();
    const onConnected = vi.fn();

    const ctrl = attachChaiNNerScopeLifecycle(shell, {
      onConnected,
      onTransientDisconnect: onTransient,
      onAccountRevoked: onRevoked,
    });

    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: null, viewKey: 'view-one', reason: 'disconnected' },
    }));
    expect(onTransient).toHaveBeenCalledTimes(1);
    expect(onRevoked).not.toHaveBeenCalled();
    expect(ctrl.getAccountEpoch()).toBe(0);

    shell.snapshot = { revoked: false, view: { viewKey: 'view-two' } };
    shell.dispatchEvent(new CustomEvent('nimi:scope-change', {
      detail: { scope: { signal: new AbortController().signal }, viewKey: 'view-two', reason: 'connected' },
    }));
    expect(onRevoked).toHaveBeenCalledTimes(1);
    expect(ctrl.getAccountEpoch()).toBe(1);
    expect(ctrl.getCurrentViewKey()).toBe('view-two');

    shell.snapshot = { revoked: true, view: null };
    shell.dispatchEvent(new CustomEvent('nimi:revoked'));
    expect(onRevoked).toHaveBeenCalledTimes(2);
    expect(ctrl.getAccountEpoch()).toBe(2);

    ctrl.dispose();
  });

  it('validates acyclic .chn DAG JSON and rejects cyclic or unknown schemas', () => {
    const allowed = new Set(['chainner:image:load', 'chainner:image:gaussian_blur', 'chainner:image:save']);

    const valid = extractValidatedChnSaveData(
      '```json\n{"nodes":[{"id":"n1","type":"regularNode","position":{"x":0,"y":0},"data":{"id":"n1","schemaId":"chainner:image:load","inputData":{}}},{"id":"n2","type":"regularNode","position":{"x":300,"y":0},"data":{"id":"n2","schemaId":"chainner:image:save","inputData":{}}}],"edges":[{"id":"e1","source":"n1","sourceHandle":"n1-0","target":"n2","targetHandle":"n2-0"}]}\n```',
      allowed,
    );
    expect(valid).not.toBeNull();
    expect(valid?.nodes).toHaveLength(2);
    expect(valid?.edges).toHaveLength(1);

    // Reject cyclic graph.
    const cyclic = extractValidatedChnSaveData(
      '```json\n{"nodes":[{"id":"n1","data":{"schemaId":"chainner:image:load"}},{"id":"n2","data":{"schemaId":"chainner:image:gaussian_blur"}}],"edges":[{"source":"n1","target":"n2"},{"source":"n2","target":"n1"}]}\n```',
      allowed,
    );
    expect(cyclic).toBeNull();

    // Reject hallucinated schemaId.
    const unknownSchema = extractValidatedChnSaveData(
      '```json\n{"nodes":[{"id":"n1","data":{"schemaId":"chainner:fake:magic"}}],"edges":[]}\n```',
      allowed,
    );
    expect(unknownSchema).toBeNull();
  });

  it('enforces Electron proxy authorization strictly to owned webContents and renderer origin', () => {
    const policy = {
      proxyHost: '127.0.0.1:45123',
      proxyOrigin: 'http://127.0.0.1:45123',
      rendererOrigin: 'https://chainner.invalid',
      allowedWebContentsIds: new Set([7]),
    };

    expect(
      shouldAuthorizeElectronProxyRequest(
        {
          url: 'http://127.0.0.1:45123/nodes',
          method: 'GET',
          webContentsId: 7,
          initiatorOrigin: 'https://chainner.invalid',
          requestHeaders: { origin: 'https://chainner.invalid' },
        },
        policy,
      ),
    ).toBe(true);

    expect(
      shouldAuthorizeElectronProxyRequest(
        {
          url: 'http://127.0.0.1:45123/run',
          method: 'POST',
          webContentsId: 7,
          initiatorOrigin: 'https://evil.example',
          requestHeaders: { origin: 'https://evil.example' },
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAuthorizeElectronProxyRequest(
        {
          url: 'http://127.0.0.1:45123/nodes',
          method: 'GET',
          webContentsId: 99,
          initiatorOrigin: 'https://chainner.invalid',
          requestHeaders: {},
        },
        policy,
      ),
    ).toBe(false);
  });
});
