# chaiNNer

Build, wire, and run visual node-graph image restoration, upscaling, and color-grading pipelines directly in your browser—ready to process pixels immediately with zero sign-in wall.

## What you can do today

- **Run real client-side pixel pipelines**: Open any of three ready-to-run node chains (*Photo Restore & 2× Enhance*, *Pixel Art Crisp 2× Upscale*, and *Film Duotone Batch Grade*) and see live per-pixel execution on the HTML5 canvas with instant per-node timing (`ms`) and output resolution readouts (`W×H`).
- **Load local images or built-in samples**: Drop or upload local PNG, JPEG, or WebP images into a **Load Image** node, or test chains against three crisp built-in sample rasters (*Vintage Scan Photo*, *Low-Res Pixel Sprite*, and *Noisy Night Street*).
- **Compose visual node graphs**: Add nodes from the categorized **Node Palette Sidebar** across **Input & Output**, **Restoration & Upscale**, **Color & Tone**, and **Geometry & Composite**:
  - `Load Image`, `Live Preview & Before/After Split`, `Export PNG / WebP`
  - `2× Bicubic / Sharp Upscale`, `Unsharp Mask / Edge Enhance`, `Median / Bilateral Denoise`
  - `Color & Levels Adjust` (Brightness, Contrast, Saturation, Gamma, Warmth), `Color Quantize / Posterize`, `Grayscale / Duotone LUT`
  - `Crop / Resize`, `Blend / Composite`
- **Wire Bezier edges with DAG safety**: Drag nodes across the dark canvas, click output and input ports to connect or disconnect Bezier wires, edit parameters live in the Inspector, and rely on built-in Kahn topological sorting with automatic cycle rejection.
- **Inspect and export results**: Compare input against output with an interactive **Before/After Split** slider, export finished images as **PNG** or **WebP**, and export or import reusable `.chn.json` chain files.
- **Design chains on demand with Nimi AI**: Open the **AI Architect** drawer to describe an image restoration or grading goal (for example, *"Build a 4-node restoration pipeline for a faded scanned photo: denoise, boost contrast and warmth, 2× sharpen upscale, and output preview"*), validate the generated DAG locally, and load and run it live on the canvas in one click.
- **Share saved chains with other Nimi Apps**: When connected to Nimi PC, chaiNNer passively registers a read-only cross-app integration (`io.github.nimiplatform.chainner.chains.v1`) exposing `chains.list` and `chains.get_graph` to authorized partner apps.

## Setup and sign-in

- No account, Python environment, cloud backend, or Nimi PC connection is required to build node graphs, process local images, inspect before/after output, export PNG/WebP images, or save and import `.chn.json` chains.
- Connecting to Nimi PC is requested only on demand when you run **AI Pipeline Architect** (`pipeline_architect` text generation slot). Model configuration is managed in Nimi Center, and cross-app provider permissions are managed in Nimi Home Integrations.

## Data and storage

- All saved node chains, node parameters, and studio preferences are stored locally in your browser's `localStorage`.
- Local images dropped into **Load Image** stay in browser memory during your session and are processed entirely on-device via HTML5 Canvas `ImageData` pixel operations; no image pixels are uploaded to external servers.
- No analytics, telemetry, or publisher external network requests are performed.
- When you invoke the **AI Pipeline Architect**, only the text prompt describing your desired image pipeline is sent to your chosen Nimi Runtime model.

## Limits and help

- Image processing runs client-side in JavaScript on RGBA `ImageData` buffers; very large uploaded photos are automatically scaled safely for responsive interactive editing, and heavyweight Python/PyTorch/ONNX neural model weights from desktop chaiNNer are not bundled in this lightweight web studio.
- Export `.chn.json` chain files to back up or move pipelines between browsers.
- Adapted from the GPL-3.0 licensed [chaiNNer](https://github.com/chaiNNer-org/chaiNNer) project by chaiNNer-org and contributors. Report Nimi adaptation issues at [nimiplatform/chaiNNer](https://github.com/nimiplatform/chaiNNer/issues).
