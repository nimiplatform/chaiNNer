import type { ImageBuffer, SampleImageId } from './types';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function hashNoise(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967295;
}

export interface SampleImageInfo {
  readonly id: SampleImageId;
  readonly name: string;
  readonly subtitle: string;
  readonly width: number;
  readonly height: number;
}

export const SAMPLE_IMAGE_CATALOG: readonly SampleImageInfo[] = Object.freeze([
  {
    id: 'vintage_photo',
    name: 'Vintage Scan Photo',
    subtitle: 'Faded mountain lake scan with dust & low contrast (160×120)',
    width: 160,
    height: 120,
  },
  {
    id: 'pixel_sprite',
    name: 'Low-Res Pixel Sprite',
    subtitle: 'Crisp retro RPG emerald crest & crystal sprite (64×64)',
    width: 64,
    height: 64,
  },
  {
    id: 'night_street',
    name: 'Noisy Night Street',
    subtitle: 'High-ISO neon alley with wet reflections & sensor grain (160×120)',
    width: 160,
    height: 120,
  },
]);

function generateVintagePhoto(): ImageBuffer {
  const width = 160;
  const height = 120;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const ny = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const nx = x / (width - 1);
      const idx = (y * width + x) * 4;

      // Warm hazy sky
      let r = 168 + (1 - ny) * 38;
      let g = 152 + (1 - ny) * 32;
      let b = 136 + (1 - ny) * 24;

      // Soft sun disc
      const sdx = nx - 0.74;
      const sdy = ny - 0.24;
      const sunDist = Math.sqrt(sdx * sdx + sdy * sdy);
      if (sunDist < 0.17) {
        const glow = Math.max(0, 1 - sunDist / 0.17);
        r += glow * 52;
        g += glow * 44;
        b += glow * 16;
      }

      // Distant mountain range
      const m1 = 0.46 - 0.14 * Math.sin(nx * 5.2 + 0.4) - 0.06 * Math.cos(nx * 11.5);
      if (ny > m1 && ny < 0.66) {
        const shade = (ny - m1) * 2.2;
        r = 108 - shade * 24;
        g = 112 - shade * 20;
        b = 124 - shade * 12;
      }

      // Closer ridge + pine treeline
      const pineWave = 0.025 * Math.abs(Math.sin(nx * 46));
      const m2 = 0.56 - 0.07 * Math.sin(nx * 3.8 + 2.1) - pineWave;
      if (ny > m2 && ny < 0.67) {
        r = 74;
        g = 90;
        b = 76;
      }

      // Calm lake reflection
      if (ny >= 0.67) {
        const ry = (ny - 0.67) / 0.33;
        const ripple = Math.sin(ny * 120 + nx * 18) * 6;
        r = 118 + (1 - ry) * 28 + ripple * 0.5;
        g = 126 + (1 - ry) * 24 + ripple * 0.4;
        b = 138 + (1 - ry) * 18 + ripple * 0.6;
        // Sun reflection column on lake
        if (Math.abs(nx - 0.74) < 0.07 + ry * 0.06) {
          r += 28;
          g += 22;
          b += 6;
        }
      }

      // Lakeside cabin silhouette + warm roof
      if (x >= 32 && x <= 62 && y >= 66 && y <= 84) {
        r = 116;
        g = 94;
        b = 78;
        // Window
        if (x >= 43 && x <= 51 && y >= 72 && y <= 78) {
          r = 216;
          g = 186;
          b = 120;
        }
      }
      // Pitched roof
      if (y >= 56 && y < 66) {
        const half = (y - 55) * 1.9;
        if (Math.abs(x - 47) <= half) {
          r = 148;
          g = 86;
          b = 72;
        }
      }

      // Faded low-contrast paper haze & slight color cast
      r = r * 0.74 + 54;
      g = g * 0.72 + 52;
      b = b * 0.68 + 50;

      // Subtle scan grain + occasional vintage dust specks
      const grain = (hashNoise(x, y, 17) - 0.5) * 24;
      const dust = hashNoise(x, y, 91);
      if (dust > 0.992) {
        r = 235;
        g = 228;
        b = 212;
      } else if (dust < 0.006) {
        r = 46;
        g = 42;
        b = 38;
      } else {
        r += grain;
        g += grain * 0.9;
        b += grain * 0.85;
      }

      data[idx] = clampByte(r);
      data[idx + 1] = clampByte(g);
      data[idx + 2] = clampByte(b);
      data[idx + 3] = 255;
    }
  }

  return { width, height, data };
}

function generatePixelSprite(): ImageBuffer {
  const width = 64;
  const height = 64;
  const data = new Uint8ClampedArray(width * height * 4);

  // Build crisp 16x16 logical pixel-art crystal shield/emblem and map 4x4 onto 64x64
  const palette: Record<string, [number, number, number]> = {
    '.': [20, 22, 36],
    S: [38, 42, 68],
    K: [14, 15, 24],
    G: [245, 190, 62],
    D: [168, 108, 28],
    V: [124, 62, 232],
    P: [176, 118, 255],
    C: [22, 198, 224],
    H: [142, 246, 255],
    W: [248, 252, 255],
  };

  const rows = [
    '..S..........S..',
    '....KKKKKKKK....',
    '...KGGGGGGGGK...',
    '..KGDDDDDDDDGK..',
    '..KGDVVVVVVDGK..',
    '..KGDVCCCCVDGK..',
    '..KGDVCHWCVDGK..',
    '..KGDVCHCCVDGK..',
    '..KGDVCCCCVDGK..',
    '...KGDVPPVDGK...',
    '...KGDVVVVDGK...',
    '....KGDDDDGK....',
    '.....KGGGGK.....',
    '......KGGK......',
    '.......KK.......',
    '.S............S.',
  ];

  for (let y = 0; y < height; y += 1) {
    const ly = Math.floor(y / 4);
    for (let x = 0; x < width; x += 1) {
      const lx = Math.floor(x / 4);
      const ch = rows[ly][lx] ?? '.';
      const [r, g, b] = palette[ch] ?? palette['.'];
      const idx = (y * width + x) * 4;
      // Add faint retro checkerboard shading on background only
      const bgShift = ch === '.' && (lx + ly) % 2 === 0 ? 4 : 0;
      data[idx] = clampByte(r + bgShift);
      data[idx + 1] = clampByte(g + bgShift);
      data[idx + 2] = clampByte(b + bgShift + 2);
      data[idx + 3] = 255;
    }
  }

  return { width, height, data };
}

function generateNightStreet(): ImageBuffer {
  const width = 160;
  const height = 120;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const ny = y / (height - 1);
    for (let x = 0; x < width; x += 1) {
      const nx = x / (width - 1);
      const idx = (y * width + x) * 4;

      // Deep indigo night sky
      let r = 14 + ny * 18;
      let g = 16 + ny * 20;
      let b = 34 + ny * 26;

      // Left & right alley buildings
      const inLeftBuilding = nx < 0.31;
      const inRightBuilding = nx > 0.69;
      if ((inLeftBuilding || inRightBuilding) && ny < 0.74) {
        r = 22;
        g = 24;
        b = 38;
        // Lit apartment windows
        const wx = x % 12;
        const wy = y % 14;
        if (wx >= 3 && wx <= 8 && wy >= 3 && wy <= 9 && hashNoise(Math.floor(x / 12), Math.floor(y / 14), 5) > 0.42) {
          r = 185;
          g = 152;
          b = 88;
        }
      }

      // Violet neon sign on left wall
      const ldx = (nx - 0.25) / 0.14;
      const ldy = (ny - 0.36) / 0.13;
      const leftGlow = Math.exp(-(ldx * ldx + ldy * ldy) * 2.4);
      r += leftGlow * 165;
      g += leftGlow * 48;
      b += leftGlow * 225;
      if (x >= 26 && x <= 48 && y >= 34 && y <= 50) {
        r = 216;
        g = 96;
        b = 255;
      }

      // Cyan neon sign on right wall
      const rdx = (nx - 0.76) / 0.14;
      const rdy = (ny - 0.44) / 0.12;
      const rightGlow = Math.exp(-(rdx * rdx + rdy * rdy) * 2.4);
      r += rightGlow * 28;
      g += rightGlow * 195;
      b += rightGlow * 230;
      if (x >= 112 && x <= 136 && y >= 46 && y <= 60) {
        r = 72;
        g = 236;
        b = 252;
      }

      // Wet reflective street asphalt
      if (ny >= 0.72) {
        const roadT = (ny - 0.72) / 0.28;
        r = 18 + roadT * 10;
        g = 20 + roadT * 10;
        b = 30 + roadT * 14;
        const streakWave = 0.65 + 0.35 * Math.sin(y * 1.4 + x * 0.25);
        // Violet puddle reflection
        const vp = Math.exp(-Math.pow((nx - 0.28) / 0.12, 2)) * streakWave;
        r += vp * 118;
        g += vp * 38;
        b += vp * 168;
        // Cyan puddle reflection
        const cp = Math.exp(-Math.pow((nx - 0.74) / 0.13, 2)) * streakWave;
        r += cp * 24;
        g += cp * 136;
        b += cp * 166;
        // Warm street centerline
        if (Math.abs(nx - 0.5) < 0.015 + roadT * 0.012) {
          r += 96;
          g += 86;
          b += 54;
        }
      }

      // Heavy high-ISO chroma & luma noise so Bilateral/Median Denoise shows dramatic clarity
      const nr = (hashNoise(x, y, 101) - 0.5) * 62;
      const ng = (hashNoise(x, y, 202) - 0.5) * 52;
      const nb = (hashNoise(x, y, 303) - 0.5) * 68;
      data[idx] = clampByte(r + nr);
      data[idx + 1] = clampByte(g + ng);
      data[idx + 2] = clampByte(b + nb);
      data[idx + 3] = 255;
    }
  }

  return { width, height, data };
}

const sampleCache: Partial<Record<SampleImageId, ImageBuffer>> = {};

export function getSampleImage(id: SampleImageId): ImageBuffer {
  const cached = sampleCache[id];
  if (cached) {
    return {
      width: cached.width,
      height: cached.height,
      data: new Uint8ClampedArray(cached.data),
    };
  }
  const generated =
    id === 'pixel_sprite'
      ? generatePixelSprite()
      : id === 'night_street'
        ? generateNightStreet()
        : generateVintagePhoto();
  sampleCache[id] = generated;
  return {
    width: generated.width,
    height: generated.height,
    data: new Uint8ClampedArray(generated.data),
  };
}

export function cloneImageBuffer(src: ImageBuffer): ImageBuffer {
  return {
    width: src.width,
    height: src.height,
    data: new Uint8ClampedArray(src.data),
  };
}

export function drawImageBufferToCanvas(
  canvas: HTMLCanvasElement,
  buffer: ImageBuffer,
): void {
  canvas.width = buffer.width;
  canvas.height = buffer.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (typeof ImageData !== 'undefined') {
    const imgData = new ImageData(new Uint8ClampedArray(buffer.data), buffer.width, buffer.height);
    ctx.putImageData(imgData, 0, 0);
  } else if (typeof ctx.createImageData === 'function') {
    const imgData = ctx.createImageData(buffer.width, buffer.height);
    imgData.data.set(buffer.data);
    ctx.putImageData(imgData, 0, 0);
  }
}

export function exportImageBufferToDataUrl(
  buffer: ImageBuffer,
  format: 'png' | 'webp' = 'png',
  quality = 92,
): string | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  drawImageBufferToCanvas(canvas, buffer);
  const mime = format === 'webp' ? 'image/webp' : 'image/png';
  const q = Math.max(0.5, Math.min(1, quality / 100));
  return canvas.toDataURL(mime, q);
}

/**
 * Decodes a user-dropped local PNG/JPEG/WebP File into a bounded RGBA ImageBuffer
 * so interactive per-pixel node chains execute smoothly in the browser.
 */
export async function loadFileToImageBuffer(
  file: File,
  maxDimension = 512,
): Promise<ImageBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected image file.'));
      el.src = url;
    });

    const scale = Math.min(1, maxDimension / Math.max(1, img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('2D canvas context is unavailable.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return {
      width,
      height,
      data: new Uint8ClampedArray(imageData.data),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
