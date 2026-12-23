import type { NimiScopeChangeReason } from '@nimiplatform/app-shell';
import { registerNimiShellElements } from '@nimiplatform/app-shell/runtime';

export interface NimiShellSnapshotViewLike {
  readonly viewKey?: string | null;
}

export interface NimiShellSnapshotLike {
  readonly revoked?: boolean;
  readonly view?: NimiShellSnapshotViewLike | null;
}

export interface NimiShellLifecycleTarget extends EventTarget {
  readonly snapshot?: NimiShellSnapshotLike | null;
}

export interface NimiScopeChangeDetail {
  readonly scope: { readonly signal?: AbortSignal } | null;
  readonly viewKey?: string | null;
  readonly retained?: boolean;
  readonly reason?: NimiScopeChangeReason | string;
}

export interface ChaiNNerScopeLifecycleHandlers {
  readonly onConnected?: (detail: NimiScopeChangeDetail, accountEpoch: number) => void;
  readonly onTransientDisconnect?: (detail: NimiScopeChangeDetail, accountEpoch: number) => void;
  readonly onAccountRevoked?: (detail: NimiScopeChangeDetail, accountEpoch: number) => void;
}

export interface ChaiNNerScopeLifecycleController {
  readonly getAccountEpoch: () => number;
  readonly getCurrentViewKey: () => string | null;
  readonly dispose: () => void;
}

let initialized = false;

function normalizeViewKey(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readSnapshotViewKey(shellElement: NimiShellLifecycleTarget): string | null {
  return normalizeViewKey(shellElement.snapshot?.view?.viewKey);
}

/**
 * Registers `<nimi-shell>` once for the native Electron renderer and injects
 * `#nimi-shell-bootstrap` in production bundles when Vite did not pre-inject it.
 */
export function initNimiShellForNativeRenderer(): void {
  if (initialized || typeof document === 'undefined') {
    return;
  }
  initialized = true;

  if (
    !document.getElementById('nimi-shell-bootstrap')
    && typeof __NIMI_APP_SHELL_BOOTSTRAP__ !== 'undefined'
  ) {
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'nimi-shell-bootstrap';
    script.textContent = JSON.stringify(__NIMI_APP_SHELL_BOOTSTRAP__);
    document.head.appendChild(script);
  }

  registerNimiShellElements();
}

/**
 * Strict App Shell 0.28.0 lifecycle controller for chaiNNer.
 * - Uses `snapshot.revoked` (boolean) and `snapshot.view?.viewKey` as the sole
 *   contract for revocation and stable view identity (never treats guest `view === null`
 *   as revocation).
 * - Maintains a monotonic `accountEpoch` that increments only on true account boundaries
 *   (revocation, sign-out, session-changed, or `viewKey` switch).
 * - Same-view transient disconnects abort active AI streams while preserving the user's
 *   node-graph canvas, draft prompt, and saved `.chn` files.
 */
export function attachChaiNNerScopeLifecycle(
  shellElement: NimiShellLifecycleTarget | null,
  handlers: ChaiNNerScopeLifecycleHandlers,
): ChaiNNerScopeLifecycleController {
  let accountEpoch = 0;
  let lastViewKey: string | null = null;

  if (!shellElement) {
    return {
      getAccountEpoch: () => accountEpoch,
      getCurrentViewKey: () => lastViewKey,
      dispose: () => undefined,
    };
  }

  if (shellElement.snapshot?.revoked === true) {
    accountEpoch += 1;
    handlers.onAccountRevoked?.(
      { scope: null, viewKey: null, retained: false, reason: 'revoked' },
      accountEpoch,
    );
  } else {
    lastViewKey = readSnapshotViewKey(shellElement);
  }

  const resolveDetailViewKey = (detail: NimiScopeChangeDetail): string | null => {
    if (detail.viewKey !== undefined) {
      return normalizeViewKey(detail.viewKey);
    }
    return readSnapshotViewKey(shellElement);
  };

  const handleScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<NimiScopeChangeDetail>).detail;
    if (!detail) return;

    const previousViewKey = lastViewKey;
    const nextViewKey = resolveDetailViewKey(detail);
    const viewSwitched = previousViewKey !== null
      && nextViewKey !== null
      && nextViewKey !== previousViewKey;

    if (detail.scope) {
      if (viewSwitched || detail.reason === 'session-changed') {
        accountEpoch += 1;
        lastViewKey = nextViewKey;
        handlers.onAccountRevoked?.(
          { scope: null, viewKey: nextViewKey, retained: false, reason: 'session-changed' },
          accountEpoch,
        );
      } else if (nextViewKey !== null) {
        lastViewKey = nextViewKey;
      }
      handlers.onConnected?.(detail, accountEpoch);
      return;
    }

    const isAccountBoundaryEnd = detail.reason === 'signed-out'
      || detail.reason === 'revoked'
      || detail.reason === 'session-changed'
      || shellElement.snapshot?.revoked === true
      || viewSwitched;

    if (isAccountBoundaryEnd) {
      accountEpoch += 1;
      lastViewKey = nextViewKey;
      handlers.onAccountRevoked?.(detail, accountEpoch);
      return;
    }

    if (nextViewKey !== null) {
      lastViewKey = nextViewKey;
    }
    handlers.onTransientDisconnect?.(detail, accountEpoch);
  };

  const handleRevoked = (): void => {
    accountEpoch += 1;
    lastViewKey = null;
    handlers.onAccountRevoked?.(
      { scope: null, viewKey: null, retained: false, reason: 'revoked' },
      accountEpoch,
    );
  };

  shellElement.addEventListener('nimi:scope-change', handleScopeChange);
  shellElement.addEventListener('nimi:revoked', handleRevoked);

  return {
    getAccountEpoch: () => accountEpoch,
    getCurrentViewKey: () => lastViewKey,
    dispose: () => {
      shellElement.removeEventListener('nimi:scope-change', handleScopeChange);
      shellElement.removeEventListener('nimi:revoked', handleRevoked);
    },
  };
}
