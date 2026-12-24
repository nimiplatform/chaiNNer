> **Independent Nimi adaptation** of [chaiNNer-org/chaiNNer](https://github.com/chaiNNer-org/chaiNNer)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# chaiNNer (Nimi Native Desktop App)

This repository restores the genuine upstream [chaiNNer](https://github.com/chaiNNer-org/chaiNNer) v0.26.1 Electron + React Flow + Python 3.11 Sanic + `chaiNNer_standard` image processing architecture as a desktop-only Nimi Native Electron App (`@nimiplatform/kit@0.27.0`, `@nimiplatform/app-shell@0.28.0`, `@nimiplatform/sdk@0.27.1`, `@nimiplatform/app-tools@0.18.1`).

## Architecture

- **Portable Standalone Python 3.11 + Sanic Backend**: `scripts/prepare-chainner-runtime.mjs` stages a SHA256-verified Astral `python-build-standalone` CPython 3.11 runtime with vendored Sanic 23.3.0 wheels and `chaiNNer_standard` (OpenCV 4.8, NumPy 1.24, Pillow 9.2, SciPy 1.9, `chainner_ext` 0.3.10, Numba 0.57, PyMatting 1.1) with zero `.venv` and zero `.pyc`.
- **Real Upstream React Flow + Chakra UI Editor**: Restored directly from upstream `src/renderer/` & `src/common/` and hosted inside Nimi Native Electron with strict channel-allowlisted preload IPC (`src-electron/preload.cts`) and authenticated loopback Sanic proxy (`src-electron/chainner-proxy.ts`).
- **Native `.chn` Format**: Full upstream `.chn` save/reopen compatibility (`src-electron/chn-file.ts`) with MD5 checksums and migration metadata.
- **Nimi AI Pipeline Architect & `integration.provide`**: Strict App Shell 0.28.0 (`snapshot.revoked`, `snapshot.view?.viewKey`, monotonic `accountEpoch`) plus `ChaiNNerChainsCompanion` (`io.github.nimiplatform.chainner.chains.v1`).

## Development & Verification

```bash
pnpm install
pnpm run typecheck
pnpm run test:app
pnpm exec nimi-app check --production
pnpm run build:electron:production
```
