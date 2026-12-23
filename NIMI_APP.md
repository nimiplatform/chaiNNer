# chaiNNer

chaiNNer is a local-first, flowchart-based image processing GUI powered by the genuine upstream chaiNNer Python 3.11 Sanic backend (`chaiNNer_standard` with OpenCV, NumPy, Pillow, SciPy, Numba, PyMatting, and `chainner_ext`) and the upstream React Flow + Chakra UI node editor.

## What You Can Do

- **Build & execute real image processing node graphs**: Load local PNG/JPEG/WebP/TIFF images, chain resize, blur, sharpen, color grading, channel manipulation, and texture nodes executed by the real embedded Python/OpenCV engine, and save processed images to disk.
- **Native `.chn` portability**: Save and reopen genuine upstream chaiNNer `.chn` chain files (including MD5 checksums and migration metadata) compatible with upstream chaiNNer.
- **On-demand Nimi AI Pipeline Architect**: Open the floating **AI Pipeline Architect** drawer whenever you want Nimi AI (`pipeline_architect` slot) to design a validated acyclic `.chn` workflow grounded in your live Python backend node schemas and load it straight into the canvas.

## First Steps

1. Launch chaiNNer — the bundled portable Python 3.11 + Sanic + `chaiNNer_standard` engine starts locally without requiring preinstalled Python or Nimi sign-in.
2. Drag nodes from the left node selector onto the React Flow canvas, connect edges, and click **Run** to process local images.
3. Click **AI Pipeline Architect** or open the Nimi Center handle whenever you want AI-assisted pipeline drafting.

## Configuration

- **AI Slot**: `pipeline_architect` (`text.generate`) — configured in Nimi Home / Nimi Center.
- **Offline-Safe Defaults**: Automatic startup update checks (`checkForUpdatesOnStartup`) are disabled by default; core `chaiNNer_standard` nodes run 100% locally offline with bundled portable Python 3.11. Optional heavy ML frameworks (PyTorch/ONNX/NCNN/TensorRT) remain user-managed inside chaiNNer's dependency manager.

## Data & Storage

All chains, settings, and runtime files live locally inside the Nimi-assigned Electron host profile (`userData`):

- `chains/*.chn`: Machine-local `.chn` node-graph files saved from the workspace or AI Pipeline Architect.
- `settings.json`, `backend-storage/`, `logs/`: Machine-local editor settings, node storage, and backend logs.

Signing out of Nimi or revoking a Nimi session immediately stops in-flight AI generations and clears account-scoped AI assistant output, while preserving your active node-graph canvas, local images, and `.chn` files.

## Limitations

- Desktop-only (`native` Electron carrier); requires Windows x64 or macOS arm64.
- Local `.chn` files and settings under `userData` are machine-local per OS profile rather than isolated per Nimi account.
- Bundled out of the box with portable Python 3.11 + `chaiNNer_standard`; optional GPU ML packages (PyTorch/TensorRT/ONNX/NCNN) are not pre-bundled due to multi-gigabyte driver-specific binaries.

## Help & Attribution

Adapted from [chaiNNer-org/chaiNNer](https://github.com/chaiNNer-org/chaiNNer) v0.26.1 under GPL-3.0. Report Nimi packaging or integration issues at [nimiplatform/chaiNNer](https://github.com/nimiplatform/chaiNNer/issues).
