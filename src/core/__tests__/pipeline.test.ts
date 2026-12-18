import { describe, expect, it } from 'vitest';
import {
  adjustColorLevels,
  applyGrayscaleDuotone,
  blendComposite,
  cropAndResize,
  denoiseImage,
  quantizeColors,
  unsharpMask,
  upscale2x,
} from '../image-ops';
import { executePipeline, topologicalSortNodes, wouldCreateCycle } from '../pipeline';
import { createStarterChains } from '../presets';
import { exportChainToChnJson, importChainFromChnJson } from '../storage';
import type { ImageBuffer } from '../types';

function createSolidBuffer(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): ImageBuffer {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return { width, height, data };
}

describe('Topological DAG Sort & Cycle Rejection (Kahn)', () => {
  it('sorts linear and diamond branching DAGs deterministically', () => {
    const nodes = [
      { id: 'd', x: 600, y: 100 },
      { id: 'b', x: 300, y: 50 },
      { id: 'c', x: 300, y: 200 },
      { id: 'a', x: 50, y: 100 },
    ];
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'a', target: 'c' },
      { source: 'b', target: 'd' },
      { source: 'c', target: 'd' },
    ];

    const res = topologicalSortNodes(nodes, edges);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.order[0]).toBe('a');
      expect(res.order[res.order.length - 1]).toBe('d');
      expect(res.order.indexOf('b')).toBeLessThan(res.order.indexOf('d'));
      expect(res.order.indexOf('c')).toBeLessThan(res.order.indexOf('d'));
    }
  });

  it('rejects 3-node cycles and self-loops via Kahn sort and wouldCreateCycle', () => {
    const nodes = [
      { id: 'n1', x: 0, y: 0 },
      { id: 'n2', x: 200, y: 0 },
      { id: 'n3', x: 400, y: 0 },
    ];
    const cyclicEdges = [
      { source: 'n1', target: 'n2' },
      { source: 'n2', target: 'n3' },
      { source: 'n3', target: 'n1' },
    ];

    const res = topologicalSortNodes(nodes, cyclicEdges);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.cycleNodes).toEqual(expect.arrayContaining(['n1', 'n2', 'n3']));
    }

    const selfLoop = topologicalSortNodes(nodes, [{ source: 'n1', target: 'n1' }]);
    expect(selfLoop.ok).toBe(false);

    const acyclicEdges = [
      { source: 'n1', target: 'n2' },
      { source: 'n2', target: 'n3' },
    ];
    expect(wouldCreateCycle(nodes, acyclicEdges, 'n3', 'n1')).toBe(true);
    expect(wouldCreateCycle(nodes, acyclicEdges, 'n1', 'n3')).toBe(false);

    const execRes = executePipeline({
      nodes: [
        { id: 'n1', type: 'denoise', label: 'A', x: 0, y: 0, params: {} },
        { id: 'n2', type: 'unsharp_mask', label: 'B', x: 200, y: 0, params: {} },
      ],
      edges: [
        { id: 'e1', source: 'n1', sourcePort: 'image', target: 'n2', targetPort: 'image' },
        { id: 'e2', source: 'n2', sourcePort: 'image', target: 'n1', targetPort: 'image' },
      ],
    });
    expect(execRes.ok).toBe(false);
    expect(execRes.error).toMatch(/cycle/i);
  });
});

describe('Real Per-Pixel Image Processing Buffer Math', () => {
  it('upscales 2x accurately across nearest, bicubic, and sharp modes', () => {
    // 4x4 checkerboard pattern
    const src = createSolidBuffer(4, 4, [20, 40, 60, 255]);
    src.data[(1 * 4 + 1) * 4] = 220;
    src.data[(1 * 4 + 1) * 4 + 1] = 180;
    src.data[(1 * 4 + 1) * 4 + 2] = 90;

    const nearest = upscale2x(src, 'nearest', 0);
    expect(nearest.width).toBe(8);
    expect(nearest.height).toBe(8);
    // Pixel (1,1) maps cleanly to 2x2 block (2..3, 2..3)
    expect(nearest.data[(2 * 8 + 2) * 4]).toBe(220);
    expect(nearest.data[(3 * 8 + 3) * 4]).toBe(220);

    const bicubic = upscale2x(src, 'bicubic', 0);
    expect(bicubic.width).toBe(8);
    expect(bicubic.height).toBe(8);
    expect(bicubic.data.length).toBe(8 * 8 * 4);

    const sharp = upscale2x(src, 'sharp', 60);
    expect(sharp.width).toBe(8);
    expect(sharp.height).toBe(8);
    expect(sharp.data[(2 * 8 + 2) * 4]).toBeGreaterThanOrEqual(bicubic.data[(2 * 8 + 2) * 4]);
  });

  it('enhances step-edge contrast with Unsharp Mask while preserving flat pixels', () => {
    // Left half = 80, right half = 180
    const width = 10;
    const height = 6;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const v = x < 5 ? 80 : 180;
        const i = (y * width + x) * 4;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
        data[i + 3] = 255;
      }
    }
    const sharpened = unsharpMask({ width, height, data }, 150, 1, 2);
    // Flat interior remains unchanged
    expect(sharpened.data[(3 * width + 1) * 4]).toBe(80);
    expect(sharpened.data[(3 * width + 8) * 4]).toBe(180);
    // Dark side of edge becomes darker, bright side becomes brighter
    expect(sharpened.data[(3 * width + 4) * 4]).toBeLessThan(80);
    expect(sharpened.data[(3 * width + 5) * 4]).toBeGreaterThan(180);
  });

  it('removes impulse spikes with Median Denoise and smooths noise with Bilateral Denoise', () => {
    const noisy = createSolidBuffer(7, 7, [100, 100, 100, 255]);
    // Inject bright dust pixel right in the center (3,3)
    const center = (3 * 7 + 3) * 4;
    noisy.data[center] = 255;
    noisy.data[center + 1] = 255;
    noisy.data[center + 2] = 255;

    const med = denoiseImage(noisy, 'median', 100, 1);
    expect(med.data[center]).toBe(100);
    expect(med.data[center + 1]).toBe(100);

    // Bilateral on slight jitter reduces variance toward neighborhood mean
    const grain = createSolidBuffer(7, 7, [120, 120, 120, 255]);
    grain.data[center] = 148;
    grain.data[center + 1] = 148;
    grain.data[center + 2] = 148;
    const bil = denoiseImage(grain, 'bilateral', 100, 1);
    expect(bil.data[center]).toBeLessThan(148);
    expect(bil.data[center]).toBeGreaterThanOrEqual(120);
  });

  it('adjusts brightness, saturation, warmth, quantization, duotone, crop, and blend accurately', () => {
    const base = createSolidBuffer(8, 8, [120, 80, 60, 255]);

    const brighter = adjustColorLevels(base, 30, 0, 0, 1, 0);
    expect(brighter.data[0]).toBeGreaterThan(120);

    const desaturated = adjustColorLevels(base, 0, 0, -100, 1, 0);
    expect(desaturated.data[0]).toBe(desaturated.data[1]);
    expect(desaturated.data[1]).toBe(desaturated.data[2]);

    const warmer = adjustColorLevels(base, 0, 0, 0, 1, 40);
    expect(warmer.data[0]).toBeGreaterThan(120);
    expect(warmer.data[2]).toBeLessThan(60);

    const quant = quantizeColors(createSolidBuffer(4, 4, [131, 63, 210, 255]), 2, 'none');
    expect([0, 255]).toContain(quant.data[0]);
    expect([0, 255]).toContain(quant.data[1]);

    const darkTone = applyGrayscaleDuotone(
      createSolidBuffer(4, 4, [10, 10, 10, 255]),
      'duotone',
      '#201050',
      '#50f0ff',
      100,
    );
    expect(darkTone.data[2]).toBeGreaterThan(darkTone.data[1]);

    const cropped = cropAndResize(createSolidBuffer(20, 20, [90, 90, 90, 255]), 10, 10, 10, 10, 50, 'nearest');
    expect(cropped.width).toBe(8);
    expect(cropped.height).toBe(8);

    const multiplied = blendComposite(
      createSolidBuffer(4, 4, [200, 200, 200, 255]),
      createSolidBuffer(4, 4, [128, 128, 128, 255]),
      'multiply',
      100,
    );
    expect(multiplied.data[0]).toBeLessThan(120);
    expect(multiplied.data[0]).toBeGreaterThan(85);
  });

  it('executes all 3 preloaded starter chains end-to-end with valid pixel dimensions', () => {
    const presets = createStarterChains();
    expect(presets).toHaveLength(3);

    const photoRes = executePipeline(presets[0]);
    expect(photoRes.ok).toBe(true);
    expect(photoRes.sourceImage?.width).toBe(160);
    expect(photoRes.finalImage?.width).toBe(320);
    expect(photoRes.finalImage?.height).toBe(240);

    const spriteRes = executePipeline(presets[1]);
    expect(spriteRes.ok).toBe(true);
    expect(spriteRes.finalImage?.width).toBe(128);
    expect(spriteRes.finalImage?.height).toBe(128);

    const duotoneRes = executePipeline(presets[2]);
    expect(duotoneRes.ok).toBe(true);
    expect(duotoneRes.finalImage?.width).toBe(160);
    expect(duotoneRes.finalImage?.height).toBe(120);
  });
});

describe('.chn.json Chain Export & Import', () => {
  it('round-trips a chain cleanly through .chn.json and rejects cyclic or invalid chains', () => {
    const starter = createStarterChains()[0];
    const json = exportChainToChnJson(starter, '2026-06-01T00:00:00.000Z');
    const parsed = JSON.parse(json) as { format: string; chain: { name: string } };
    expect(parsed.format).toBe('chainner.chn.json');
    expect(parsed.chain.name).toBe('Photo Restore & 2× Enhance');

    const imported = importChainFromChnJson(json);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.chain.nodes).toHaveLength(starter.nodes.length);
      expect(imported.chain.edges).toHaveLength(starter.edges.length);
    }

    const cyclicImport = importChainFromChnJson(
      JSON.stringify({
        name: 'Cyclic Trap',
        nodes: [
          { id: 'a', type: 'denoise', label: 'A' },
          { id: 'b', type: 'unsharp_mask', label: 'B' },
        ],
        edges: [
          { source: 'a', target: 'b' },
          { source: 'b', target: 'a' },
        ],
      }),
    );
    expect(cyclicImport.ok).toBe(false);

    const badType = importChainFromChnJson(
      JSON.stringify({
        name: 'Unknown',
        nodes: [{ id: 'a', type: 'nonexistent_op', label: 'Bad' }],
        edges: [],
      }),
    );
    expect(badType.ok).toBe(false);
  });
});
