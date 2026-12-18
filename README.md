# chaiNNer (Nimi App Adaptation)

Local-first node-graph image processing and restoration studio adapted from [chaiNNer](https://github.com/chaiNNer-org/chaiNNer) for Nimi (`managed-web` + `web`).

- **Upstream repository**: `https://github.com/chaiNNer-org/chaiNNer`
- **Upstream baseline commit**: `f223edb` (`Implemented Ukrainian translation for a frontend (#3359)`)
- **License**: GPL-3.0 (see [LICENSE](./LICENSE))
- **Carriers**: `managed-web`, `web` (dev port `4511`)
- **AI Slot**: `pipeline_architect` (`text.generate`, required, on-demand inside the AI Pipeline Architect drawer)
- **Cross-App Integration**: `io.github.nimiplatform.chainner.chains.v1` (`chains.list`, `chains.get_graph`)

## Development Commands

```bash
pnpm install
pnpm exec nimi-app sync
pnpm run dev:web
pnpm run typecheck
pnpm test
pnpm run build
pnpm run build:web
pnpm exec nimi-app check --json
pnpm exec nimi-app pack --target desktop-universal --json
```
