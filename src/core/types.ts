export interface ImageBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type SampleImageId = 'vintage_photo' | 'pixel_sprite' | 'night_street';

export type NodeCategory = 'input' | 'restoration' | 'color' | 'geometry' | 'output';

export type NodeType =
  | 'load_image'
  | 'upscale_2x'
  | 'unsharp_mask'
  | 'denoise'
  | 'color_levels'
  | 'color_quantize'
  | 'grayscale_duotone'
  | 'crop_resize'
  | 'blend_composite'
  | 'preview_output'
  | 'export_output';

export type NodeParamValue = string | number | boolean;

export interface PortSpec {
  readonly id: string;
  readonly label: string;
  readonly kind: 'image';
}

export interface NodeParamSpec {
  readonly key: string;
  readonly label: string;
  readonly kind: 'range' | 'select' | 'color' | 'text';
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly unit?: string;
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}

export interface NodeDefinition {
  readonly type: NodeType;
  readonly title: string;
  readonly shortTitle: string;
  readonly category: NodeCategory;
  readonly accent: string;
  readonly description: string;
  readonly inputs: readonly PortSpec[];
  readonly outputs: readonly PortSpec[];
  readonly defaultParams: Readonly<Record<string, NodeParamValue>>;
  readonly paramSpecs: readonly NodeParamSpec[];
}

export interface ChainNode {
  readonly id: string;
  readonly type: NodeType;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly params: Record<string, NodeParamValue>;
}

export interface ChainEdge {
  readonly id: string;
  readonly source: string;
  readonly sourcePort: string;
  readonly target: string;
  readonly targetPort: string;
}

export interface ChainGraph {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly nodes: ChainNode[];
  readonly edges: ChainEdge[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ChainWorkspace {
  readonly version: 1;
  readonly activeChainId: string;
  readonly chains: ChainGraph[];
  readonly autoRun: boolean;
}

export interface NodeExecutionMetric {
  readonly nodeId: string;
  readonly status: 'ok' | 'idle' | 'error';
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly error?: string;
}

export interface PipelineExecutionResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly cycleNodes?: readonly string[];
  readonly order: readonly string[];
  readonly outputs: Readonly<Record<string, ImageBuffer>>;
  readonly sourceImage: ImageBuffer | null;
  readonly finalImage: ImageBuffer | null;
  readonly finalNodeId: string | null;
  readonly metrics: Readonly<Record<string, NodeExecutionMetric>>;
  readonly totalMs: number;
}

export const CATEGORY_META: Readonly<
  Record<
    NodeCategory,
    {
      readonly label: string;
      readonly accent: string;
      readonly badgeBg: string;
    }
  >
> = Object.freeze({
  input: {
    label: 'Input',
    accent: '#8b5cf6',
    badgeBg: 'rgba(139, 92, 246, 0.16)',
  },
  restoration: {
    label: 'Restoration & Upscale',
    accent: '#06b6d4',
    badgeBg: 'rgba(6, 182, 212, 0.16)',
  },
  color: {
    label: 'Color & Tone',
    accent: '#f59e0b',
    badgeBg: 'rgba(245, 158, 11, 0.16)',
  },
  geometry: {
    label: 'Geometry & Composite',
    accent: '#ec4899',
    badgeBg: 'rgba(236, 72, 153, 0.16)',
  },
  output: {
    label: 'Output',
    accent: '#10b981',
    badgeBg: 'rgba(16, 185, 129, 0.16)',
  },
});

export const NODE_DEFINITIONS: Readonly<Record<NodeType, NodeDefinition>> = Object.freeze({
  load_image: {
    type: 'load_image',
    title: 'Load Image',
    shortTitle: 'Load Image',
    category: 'input',
    accent: '#8b5cf6',
    description: 'Loads a built-in raster sample or a user-dropped local PNG/JPEG/WebP image.',
    inputs: [],
    outputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    defaultParams: {
      source: 'vintage_photo',
      customName: '',
    },
    paramSpecs: [
      {
        key: 'source',
        label: 'Source Raster',
        kind: 'select',
        options: [
          { value: 'vintage_photo', label: 'Vintage Scan Photo (160×120)' },
          { value: 'pixel_sprite', label: 'Low-Res Pixel Sprite (64×64)' },
          { value: 'night_street', label: 'Noisy Night Street (160×120)' },
          { value: 'custom', label: 'Dropped Local Image' },
        ],
      },
    ],
  },
  upscale_2x: {
    type: 'upscale_2x',
    title: '2× Bicubic / Sharp Upscale',
    shortTitle: '2× Upscale',
    category: 'restoration',
    accent: '#06b6d4',
    description: 'Doubles width and height using Catmull-Rom bicubic, edge-sharp, or nearest pixel scaling.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Upscaled', kind: 'image' }],
    defaultParams: {
      mode: 'sharp',
      sharpness: 45,
    },
    paramSpecs: [
      {
        key: 'mode',
        label: 'Resampler',
        kind: 'select',
        options: [
          { value: 'sharp', label: '2× Sharp Bicubic' },
          { value: 'bicubic', label: '2× Catmull-Rom Bicubic' },
          { value: 'nearest', label: '2× Nearest (Pixel Art)' },
        ],
      },
      {
        key: 'sharpness',
        label: 'Edge Crispness',
        kind: 'range',
        min: 0,
        max: 100,
        step: 5,
        unit: '%',
      },
    ],
  },
  unsharp_mask: {
    type: 'unsharp_mask',
    title: 'Unsharp Mask / Edge Enhance',
    shortTitle: 'Unsharp Mask',
    category: 'restoration',
    accent: '#06b6d4',
    description: 'Enhances micro-contrast and crisp detail edges with thresholded unsharp masking.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Sharpened', kind: 'image' }],
    defaultParams: {
      amount: 110,
      radius: 1,
      threshold: 4,
    },
    paramSpecs: [
      { key: 'amount', label: 'Amount', kind: 'range', min: 0, max: 250, step: 5, unit: '%' },
      { key: 'radius', label: 'Radius', kind: 'range', min: 1, max: 3, step: 1, unit: 'px' },
      { key: 'threshold', label: 'Threshold', kind: 'range', min: 0, max: 32, step: 1 },
    ],
  },
  denoise: {
    type: 'denoise',
    title: 'Median / Bilateral Denoise',
    shortTitle: 'Denoise',
    category: 'restoration',
    accent: '#06b6d4',
    description: 'Suppresses scan speckles and ISO chroma/luma grain while preserving structure.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Denoised', kind: 'image' }],
    defaultParams: {
      method: 'bilateral',
      strength: 65,
      radius: 1,
    },
    paramSpecs: [
      {
        key: 'method',
        label: 'Filter Kernel',
        kind: 'select',
        options: [
          { value: 'bilateral', label: 'Bilateral (Edge-Preserving)' },
          { value: 'median', label: 'Median (Impulse / Dust)' },
        ],
      },
      { key: 'strength', label: 'Strength', kind: 'range', min: 10, max: 100, step: 5, unit: '%' },
      { key: 'radius', label: 'Kernel Radius', kind: 'range', min: 1, max: 2, step: 1, unit: 'px' },
    ],
  },
  color_levels: {
    type: 'color_levels',
    title: 'Color & Levels Adjust',
    shortTitle: 'Color & Levels',
    category: 'color',
    accent: '#f59e0b',
    description: 'Adjusts exposure brightness, contrast, saturation, gamma curve, and warmth balance.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Adjusted', kind: 'image' }],
    defaultParams: {
      brightness: 6,
      contrast: 22,
      saturation: 18,
      gamma: 1.05,
      warmth: 12,
    },
    paramSpecs: [
      { key: 'brightness', label: 'Brightness', kind: 'range', min: -100, max: 100, step: 2 },
      { key: 'contrast', label: 'Contrast', kind: 'range', min: -100, max: 100, step: 2 },
      { key: 'saturation', label: 'Saturation', kind: 'range', min: -100, max: 100, step: 2 },
      { key: 'gamma', label: 'Gamma', kind: 'range', min: 0.4, max: 2.4, step: 0.05 },
      { key: 'warmth', label: 'Warmth', kind: 'range', min: -50, max: 50, step: 2 },
    ],
  },
  color_quantize: {
    type: 'color_quantize',
    title: 'Color Quantize / Posterize',
    shortTitle: 'Quantize',
    category: 'color',
    accent: '#f59e0b',
    description: 'Reduces bit depth per channel with optional 4×4 Bayer ordered dithering.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Quantized', kind: 'image' }],
    defaultParams: {
      levels: 6,
      dither: 'ordered',
    },
    paramSpecs: [
      { key: 'levels', label: 'Levels / Channel', kind: 'range', min: 2, max: 16, step: 1 },
      {
        key: 'dither',
        label: 'Dithering',
        kind: 'select',
        options: [
          { value: 'none', label: 'None (Hard Posterize)' },
          { value: 'ordered', label: 'Bayer 4×4 Ordered' },
        ],
      },
    ],
  },
  grayscale_duotone: {
    type: 'grayscale_duotone',
    title: 'Grayscale / Duotone LUT',
    shortTitle: 'Duotone LUT',
    category: 'color',
    accent: '#f59e0b',
    description: 'Maps Rec.709 luminance through grayscale, warm sepia, or a custom 2-color Duotone LUT.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Graded', kind: 'image' }],
    defaultParams: {
      mode: 'duotone',
      shadowHex: '#1d1147',
      highlightHex: '#4ef2ff',
      intensity: 90,
    },
    paramSpecs: [
      {
        key: 'mode',
        label: 'LUT Mode',
        kind: 'select',
        options: [
          { value: 'duotone', label: 'Duotone Shadow → Highlight' },
          { value: 'grayscale', label: 'Rec.709 Grayscale' },
          { value: 'sepia', label: 'Warm Archival Sepia' },
        ],
      },
      { key: 'shadowHex', label: 'Shadow Tone', kind: 'color' },
      { key: 'highlightHex', label: 'Highlight Tone', kind: 'color' },
      { key: 'intensity', label: 'Mix Intensity', kind: 'range', min: 0, max: 100, step: 5, unit: '%' },
    ],
  },
  crop_resize: {
    type: 'crop_resize',
    title: 'Crop / Resize',
    shortTitle: 'Crop / Resize',
    category: 'geometry',
    accent: '#ec4899',
    description: 'Trims margins by percentage and scales dimensions with bilinear or nearest resampling.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Resized', kind: 'image' }],
    defaultParams: {
      cropTop: 0,
      cropRight: 0,
      cropBottom: 0,
      cropLeft: 0,
      scalePercent: 100,
      filter: 'bilinear',
    },
    paramSpecs: [
      { key: 'cropTop', label: 'Crop Top', kind: 'range', min: 0, max: 35, step: 1, unit: '%' },
      { key: 'cropBottom', label: 'Crop Bottom', kind: 'range', min: 0, max: 35, step: 1, unit: '%' },
      { key: 'cropLeft', label: 'Crop Left', kind: 'range', min: 0, max: 35, step: 1, unit: '%' },
      { key: 'cropRight', label: 'Crop Right', kind: 'range', min: 0, max: 35, step: 1, unit: '%' },
      { key: 'scalePercent', label: 'Scale', kind: 'range', min: 25, max: 200, step: 5, unit: '%' },
      {
        key: 'filter',
        label: 'Filter',
        kind: 'select',
        options: [
          { value: 'bilinear', label: 'Bilinear Smooth' },
          { value: 'nearest', label: 'Nearest Crisp' },
        ],
      },
    ],
  },
  blend_composite: {
    type: 'blend_composite',
    title: 'Blend / Composite',
    shortTitle: 'Blend',
    category: 'geometry',
    accent: '#ec4899',
    description: 'Composites two image branches using Normal, Multiply, Screen, Overlay, or Difference.',
    inputs: [
      { id: 'base', label: 'Base A', kind: 'image' },
      { id: 'overlay', label: 'Overlay B', kind: 'image' },
    ],
    outputs: [{ id: 'image', label: 'Composite', kind: 'image' }],
    defaultParams: {
      mode: 'overlay',
      opacity: 60,
    },
    paramSpecs: [
      {
        key: 'mode',
        label: 'Blend Mode',
        kind: 'select',
        options: [
          { value: 'normal', label: 'Normal Alpha' },
          { value: 'multiply', label: 'Multiply' },
          { value: 'screen', label: 'Screen' },
          { value: 'overlay', label: 'Overlay' },
          { value: 'difference', label: 'Difference' },
        ],
      },
      { key: 'opacity', label: 'Opacity', kind: 'range', min: 0, max: 100, step: 5, unit: '%' },
    ],
  },
  preview_output: {
    type: 'preview_output',
    title: 'Live Preview & Before/After Split',
    shortTitle: 'Live Preview',
    category: 'output',
    accent: '#10b981',
    description: 'Displays the processed pipeline image in the live inspector with before/after split.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [{ id: 'image', label: 'Pass-through', kind: 'image' }],
    defaultParams: {
      viewMode: 'split',
      splitPercent: 52,
    },
    paramSpecs: [
      {
        key: 'viewMode',
        label: 'View Mode',
        kind: 'select',
        options: [
          { value: 'split', label: 'Before / After Split' },
          { value: 'after', label: 'Processed Output' },
          { value: 'before', label: 'Original Source' },
        ],
      },
      { key: 'splitPercent', label: 'Split Position', kind: 'range', min: 0, max: 100, step: 1, unit: '%' },
    ],
  },
  export_output: {
    type: 'export_output',
    title: 'Export PNG / WebP',
    shortTitle: 'Export Image',
    category: 'output',
    accent: '#10b981',
    description: 'Prepares final raster output for lossless PNG or WebP client-side download.',
    inputs: [{ id: 'image', label: 'Image', kind: 'image' }],
    outputs: [],
    defaultParams: {
      format: 'png',
      quality: 92,
      filename: 'chainner-output',
    },
    paramSpecs: [
      {
        key: 'format',
        label: 'Format',
        kind: 'select',
        options: [
          { value: 'png', label: 'Lossless PNG' },
          { value: 'webp', label: 'WebP Compressed' },
        ],
      },
      { key: 'quality', label: 'WebP Quality', kind: 'range', min: 50, max: 100, step: 2, unit: '%' },
      { key: 'filename', label: 'Base Filename', kind: 'text' },
    ],
  },
});

export const NODE_TYPE_LIST: readonly NodeType[] = Object.freeze(
  Object.keys(NODE_DEFINITIONS) as NodeType[],
);

export function isValidNodeType(value: unknown): value is NodeType {
  return typeof value === 'string' && value in NODE_DEFINITIONS;
}

export function createNodeId(prefix = 'node'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createEdgeId(source: string, sourcePort: string, target: string, targetPort: string): string {
  return `edge_${source}_${sourcePort}__${target}_${targetPort}`;
}
