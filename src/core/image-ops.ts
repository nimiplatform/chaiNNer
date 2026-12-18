import type { ImageBuffer } from './types';

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function clampIndex(v: number, max: number): number {
  return v < 0 ? 0 : v > max ? max : v;
}

/**
 * Catmull-Rom cubic interpolation kernel (a = -0.5).
 */
function cubicWeight(t: number): number {
  const a = -0.5;
  const x = Math.abs(t);
  if (x <= 1) {
    return (a + 2) * x * x * x - (a + 3) * x * x + 1;
  }
  if (x < 2) {
    return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a;
  }
  return 0;
}

export function resizeNearest(src: ImageBuffer, dstW: number, dstH: number): ImageBuffer {
  const width = Math.max(1, Math.round(dstW));
  const height = Math.max(1, Math.round(dstH));
  const out = new Uint8ClampedArray(width * height * 4);
  const xRatio = src.width / width;
  const yRatio = src.height / height;

  for (let y = 0; y < height; y += 1) {
    const sy = clampIndex(Math.floor(y * yRatio), src.height - 1);
    for (let x = 0; x < width; x += 1) {
      const sx = clampIndex(Math.floor(x * xRatio), src.width - 1);
      const si = (sy * src.width + sx) * 4;
      const di = (y * width + x) * 4;
      out[di] = src.data[si];
      out[di + 1] = src.data[si + 1];
      out[di + 2] = src.data[si + 2];
      out[di + 3] = src.data[si + 3];
    }
  }
  return { width, height, data: out };
}

export function resizeBilinear(src: ImageBuffer, dstW: number, dstH: number): ImageBuffer {
  const width = Math.max(1, Math.round(dstW));
  const height = Math.max(1, Math.round(dstH));
  const out = new Uint8ClampedArray(width * height * 4);
  const scaleX = src.width / width;
  const scaleY = src.height / height;

  for (let y = 0; y < height; y += 1) {
    const fy = (y + 0.5) * scaleY - 0.5;
    const y0 = clampIndex(Math.floor(fy), src.height - 1);
    const y1 = clampIndex(y0 + 1, src.height - 1);
    const wy = Math.max(0, Math.min(1, fy - Math.floor(fy)));

    for (let x = 0; x < width; x += 1) {
      const fx = (x + 0.5) * scaleX - 0.5;
      const x0 = clampIndex(Math.floor(fx), src.width - 1);
      const x1 = clampIndex(x0 + 1, src.width - 1);
      const wx = Math.max(0, Math.min(1, fx - Math.floor(fx)));

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;
      const di = (y * width + x) * 4;

      const w00 = (1 - wx) * (1 - wy);
      const w10 = wx * (1 - wy);
      const w01 = (1 - wx) * wy;
      const w11 = wx * wy;

      for (let c = 0; c < 4; c += 1) {
        out[di + c] = clampByte(
          src.data[i00 + c] * w00 +
            src.data[i10 + c] * w10 +
            src.data[i01 + c] * w01 +
            src.data[i11 + c] * w11,
        );
      }
    }
  }
  return { width, height, data: out };
}

/**
 * 2x Catmull-Rom bicubic, sharp-enhanced bicubic, or nearest-neighbor upscale.
 */
export function upscale2x(
  src: ImageBuffer,
  mode: 'bicubic' | 'sharp' | 'nearest' = 'sharp',
  sharpness = 45,
): ImageBuffer {
  const width = src.width * 2;
  const height = src.height * 2;

  if (mode === 'nearest') {
    return resizeNearest(src, width, height);
  }

  const out = new Uint8ClampedArray(width * height * 4);
  const maxX = src.width - 1;
  const maxY = src.height - 1;

  for (let y = 0; y < height; y += 1) {
    const sy = (y + 0.5) * 0.5 - 0.5;
    const iy = Math.floor(sy);
    const dy = sy - iy;
    const wy = [
      cubicWeight(dy + 1),
      cubicWeight(dy),
      cubicWeight(dy - 1),
      cubicWeight(dy - 2),
    ];

    for (let x = 0; x < width; x += 1) {
      const sx = (x + 0.5) * 0.5 - 0.5;
      const ix = Math.floor(sx);
      const dx = sx - ix;
      const wx = [
        cubicWeight(dx + 1),
        cubicWeight(dx),
        cubicWeight(dx - 1),
        cubicWeight(dx - 2),
      ];

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let weightSum = 0;

      for (let ky = -1; ky <= 2; ky += 1) {
        const py = clampIndex(iy + ky, maxY);
        const wky = wy[ky + 1];
        for (let kx = -1; kx <= 2; kx += 1) {
          const px = clampIndex(ix + kx, maxX);
          const w = wky * wx[kx + 1];
          const si = (py * src.width + px) * 4;
          r += src.data[si] * w;
          g += src.data[si + 1] * w;
          b += src.data[si + 2] * w;
          a += src.data[si + 3] * w;
          weightSum += w;
        }
      }

      const inv = weightSum !== 0 ? 1 / weightSum : 1;
      const di = (y * width + x) * 4;
      out[di] = clampByte(r * inv);
      out[di + 1] = clampByte(g * inv);
      out[di + 2] = clampByte(b * inv);
      out[di + 3] = clampByte(a * inv);
    }
  }

  const bicubicResult: ImageBuffer = { width, height, data: out };
  if (mode === 'sharp' && sharpness > 0) {
    return unsharpMask(bicubicResult, sharpness * 1.4, 1, 2);
  }
  return bicubicResult;
}

/**
 * Separable box blur helper used for unsharp masking.
 */
function boxBlur(src: ImageBuffer, radius: number): Uint8ClampedArray {
  const r = Math.max(1, Math.min(3, Math.round(radius)));
  const { width, height, data } = src;
  const temp = new Float32Array(width * height * 4);
  const out = new Uint8ClampedArray(width * height * 4);
  const span = r * 2 + 1;

  // Horizontal pass
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let k = -r; k <= r; k += 1) {
        const px = clampIndex(x + k, width - 1);
        const si = (y * width + px) * 4;
        sr += data[si];
        sg += data[si + 1];
        sb += data[si + 2];
        sa += data[si + 3];
      }
      const di = (y * width + x) * 4;
      temp[di] = sr / span;
      temp[di + 1] = sg / span;
      temp[di + 2] = sb / span;
      temp[di + 3] = sa / span;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let k = -r; k <= r; k += 1) {
        const py = clampIndex(y + k, height - 1);
        const si = (py * width + x) * 4;
        sr += temp[si];
        sg += temp[si + 1];
        sb += temp[si + 2];
        sa += temp[si + 3];
      }
      const di = (y * width + x) * 4;
      out[di] = clampByte(sr / span);
      out[di + 1] = clampByte(sg / span);
      out[di + 2] = clampByte(sb / span);
      out[di + 3] = clampByte(sa / span);
    }
  }

  return out;
}

/**
 * Unsharp Mask / Edge Enhance filter.
 */
export function unsharpMask(
  src: ImageBuffer,
  amount = 110,
  radius = 1,
  threshold = 4,
): ImageBuffer {
  const blurred = boxBlur(src, radius);
  const out = new Uint8ClampedArray(src.data.length);
  const gain = Math.max(0, amount) / 100;
  const thresh = Math.max(0, threshold);

  for (let i = 0; i < src.data.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const orig = src.data[i + c];
      const diff = orig - blurred[i + c];
      if (Math.abs(diff) >= thresh) {
        out[i + c] = clampByte(orig + diff * gain);
      } else {
        out[i + c] = orig;
      }
    }
    out[i + 3] = src.data[i + 3];
  }

  return { width: src.width, height: src.height, data: out };
}

/**
 * Edge-preserving Bilateral or Impulse-suppressing Median Denoise filter.
 */
export function denoiseImage(
  src: ImageBuffer,
  method: 'bilateral' | 'median' = 'bilateral',
  strength = 65,
  radius = 1,
): ImageBuffer {
  const { width, height, data } = src;
  const r = Math.max(1, Math.min(2, Math.round(radius)));
  const out = new Uint8ClampedArray(data.length);
  const mix = Math.max(0, Math.min(1, strength / 100));

  if (method === 'median') {
    const windowSize = (r * 2 + 1) * (r * 2 + 1);
    const rVals = new Uint8Array(windowSize);
    const gVals = new Uint8Array(windowSize);
    const bVals = new Uint8Array(windowSize);
    const mid = Math.floor(windowSize / 2);

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let count = 0;
        for (let ky = -r; ky <= r; ky += 1) {
          const py = clampIndex(y + ky, height - 1);
          for (let kx = -r; kx <= r; kx += 1) {
            const px = clampIndex(x + kx, width - 1);
            const si = (py * width + px) * 4;
            rVals[count] = data[si];
            gVals[count] = data[si + 1];
            bVals[count] = data[si + 2];
            count += 1;
          }
        }
        rVals.sort();
        gVals.sort();
        bVals.sort();
        const di = (y * width + x) * 4;
        out[di] = clampByte(data[di] * (1 - mix) + rVals[mid] * mix);
        out[di + 1] = clampByte(data[di + 1] * (1 - mix) + gVals[mid] * mix);
        out[di + 2] = clampByte(data[di + 2] * (1 - mix) + bVals[mid] * mix);
        out[di + 3] = data[di + 3];
      }
    }
    return { width, height, data: out };
  }

  // Bilateral filter: combines spatial Gaussian weight with RGB range similarity weight
  const sigmaSpatial = r * 1.15;
  const sigmaRange = 14 + mix * 58;
  const twoSigmaSpatialSq = 2 * sigmaSpatial * sigmaSpatial;
  const twoSigmaRangeSq = 2 * sigmaRange * sigmaRange;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const ci = (y * width + x) * 4;
      const cr = data[ci];
      const cg = data[ci + 1];
      const cb = data[ci + 2];

      let wr = 0;
      let wg = 0;
      let wb = 0;
      let wSum = 0;

      for (let ky = -r; ky <= r; ky += 1) {
        const py = clampIndex(y + ky, height - 1);
        for (let kx = -r; kx <= r; kx += 1) {
          const px = clampIndex(x + kx, width - 1);
          const si = (py * width + px) * 4;
          const dr = data[si] - cr;
          const dg = data[si + 1] - cg;
          const db = data[si + 2] - cb;
          const distSq = kx * kx + ky * ky;
          const colorSq = (dr * dr + dg * dg + db * db) / 3;
          const w = Math.exp(-distSq / twoSigmaSpatialSq - colorSq / twoSigmaRangeSq);
          wr += data[si] * w;
          wg += data[si + 1] * w;
          wb += data[si + 2] * w;
          wSum += w;
        }
      }

      const fr = wr / wSum;
      const fg = wg / wSum;
      const fb = wb / wSum;
      out[ci] = clampByte(cr * (1 - mix) + fr * mix);
      out[ci + 1] = clampByte(cg * (1 - mix) + fg * mix);
      out[ci + 2] = clampByte(cb * (1 - mix) + fb * mix);
      out[ci + 3] = data[ci + 3];
    }
  }

  return { width, height, data: out };
}

/**
 * Per-pixel Brightness, Contrast, Saturation, Gamma, and Warmth adjustment.
 */
export function adjustColorLevels(
  src: ImageBuffer,
  brightness = 0,
  contrast = 0,
  saturation = 0,
  gamma = 1,
  warmth = 0,
): ImageBuffer {
  const out = new Uint8ClampedArray(src.data.length);
  const brightShift = brightness * 1.4;
  const cVal = Math.max(-100, Math.min(100, contrast)) * 2.55;
  const contrastFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));
  const satFactor = Math.max(0, 1 + saturation / 100);
  const invGamma = 1 / Math.max(0.25, Math.min(3.5, gamma));
  const warmShift = warmth * 0.85;

  // Precompute gamma LUT for fast deterministic execution
  const gammaLut = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    gammaLut[i] = Math.pow(i / 255, invGamma) * 255;
  }

  for (let i = 0; i < src.data.length; i += 4) {
    let r = gammaLut[src.data[i]];
    let g = gammaLut[src.data[i + 1]];
    let b = gammaLut[src.data[i + 2]];

    // Contrast & brightness
    r = contrastFactor * (r - 128) + 128 + brightShift;
    g = contrastFactor * (g - 128) + 128 + brightShift;
    b = contrastFactor * (b - 128) + 128 + brightShift;

    // Warmth shift
    r += warmShift;
    g += warmShift * 0.18;
    b -= warmShift * 0.85;

    // Luminance-preserving saturation
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = luma + (r - luma) * satFactor;
    g = luma + (g - luma) * satFactor;
    b = luma + (b - luma) * satFactor;

    out[i] = clampByte(r);
    out[i + 1] = clampByte(g);
    out[i + 2] = clampByte(b);
    out[i + 3] = src.data[i + 3];
  }

  return { width: src.width, height: src.height, data: out };
}

const BAYER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

/**
 * Color Quantize / Posterize with optional 4x4 Bayer ordered dithering.
 */
export function quantizeColors(
  src: ImageBuffer,
  levels = 6,
  dither: 'none' | 'ordered' = 'ordered',
): ImageBuffer {
  const { width, height, data } = src;
  const out = new Uint8ClampedArray(data.length);
  const clampedLevels = Math.max(2, Math.min(16, Math.round(levels)));
  const step = 255 / (clampedLevels - 1);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const ditherOffset =
        dither === 'ordered'
          ? ((BAYER_4X4[(y & 3) * 4 + (x & 3)] / 16) - 0.5) * step * 0.75
          : 0;
      for (let c = 0; c < 3; c += 1) {
        const q = Math.round((data[i + c] + ditherOffset) / step) * step;
        out[i + c] = clampByte(q);
      }
      out[i + 3] = data[i + 3];
    }
  }

  return { width, height, data: out };
}

export function parseHexRgb(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  return fallback;
}

/**
 * Grayscale, Archival Sepia, or 2-color Duotone LUT grading.
 */
export function applyGrayscaleDuotone(
  src: ImageBuffer,
  mode: 'duotone' | 'grayscale' | 'sepia' = 'duotone',
  shadowHex = '#1d1147',
  highlightHex = '#4ef2ff',
  intensity = 90,
): ImageBuffer {
  const out = new Uint8ClampedArray(src.data.length);
  const mix = Math.max(0, Math.min(1, intensity / 100));
  const shadow = parseHexRgb(shadowHex, [29, 17, 71]);
  const highlight = parseHexRgb(highlightHex, [78, 242, 255]);

  for (let i = 0; i < src.data.length; i += 4) {
    const r = src.data[i];
    const g = src.data[i + 1];
    const b = src.data[i + 2];
    const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

    let tr = luma * 255;
    let tg = luma * 255;
    let tb = luma * 255;

    if (mode === 'sepia') {
      tr = Math.min(255, r * 0.393 + g * 0.769 + b * 0.189);
      tg = Math.min(255, r * 0.349 + g * 0.686 + b * 0.168);
      tb = Math.min(255, r * 0.272 + g * 0.534 + b * 0.131);
    } else if (mode === 'duotone') {
      // S-curve contrast lift in luminance for vivid duotone separation
      const t = Math.max(0, Math.min(1, luma * luma * (3 - 2 * luma)));
      tr = shadow[0] + (highlight[0] - shadow[0]) * t;
      tg = shadow[1] + (highlight[1] - shadow[1]) * t;
      tb = shadow[2] + (highlight[2] - shadow[2]) * t;
    }

    out[i] = clampByte(r * (1 - mix) + tr * mix);
    out[i + 1] = clampByte(g * (1 - mix) + tg * mix);
    out[i + 2] = clampByte(b * (1 - mix) + tb * mix);
    out[i + 3] = src.data[i + 3];
  }

  return { width: src.width, height: src.height, data: out };
}

/**
 * Percentage margin crop + bilinear or nearest scale.
 */
export function cropAndResize(
  src: ImageBuffer,
  cropTop = 0,
  cropRight = 0,
  cropBottom = 0,
  cropLeft = 0,
  scalePercent = 100,
  filter: 'bilinear' | 'nearest' = 'bilinear',
): ImageBuffer {
  const left = Math.floor((Math.max(0, Math.min(40, cropLeft)) / 100) * src.width);
  const right = Math.floor((Math.max(0, Math.min(40, cropRight)) / 100) * src.width);
  const top = Math.floor((Math.max(0, Math.min(40, cropTop)) / 100) * src.height);
  const bottom = Math.floor((Math.max(0, Math.min(40, cropBottom)) / 100) * src.height);

  const cw = Math.max(4, src.width - left - right);
  const ch = Math.max(4, src.height - top - bottom);
  const cropped = new Uint8ClampedArray(cw * ch * 4);

  for (let y = 0; y < ch; y += 1) {
    const sy = clampIndex(top + y, src.height - 1);
    for (let x = 0; x < cw; x += 1) {
      const sx = clampIndex(left + x, src.width - 1);
      const si = (sy * src.width + sx) * 4;
      const di = (y * cw + x) * 4;
      cropped[di] = src.data[si];
      cropped[di + 1] = src.data[si + 1];
      cropped[di + 2] = src.data[si + 2];
      cropped[di + 3] = src.data[si + 3];
    }
  }

  const croppedBuf: ImageBuffer = { width: cw, height: ch, data: cropped };
  const clampedScale = Math.max(25, Math.min(200, scalePercent));
  if (clampedScale === 100) return croppedBuf;

  const targetW = Math.max(4, Math.round((cw * clampedScale) / 100));
  const targetH = Math.max(4, Math.round((ch * clampedScale) / 100));
  return filter === 'nearest'
    ? resizeNearest(croppedBuf, targetW, targetH)
    : resizeBilinear(croppedBuf, targetW, targetH);
}

/**
 * Dual-input pixel Blend / Composite node.
 */
export function blendComposite(
  base: ImageBuffer,
  overlay: ImageBuffer,
  mode: 'normal' | 'multiply' | 'screen' | 'overlay' | 'difference' = 'overlay',
  opacity = 60,
): ImageBuffer {
  const alignedOverlay =
    overlay.width === base.width && overlay.height === base.height
      ? overlay
      : resizeBilinear(overlay, base.width, base.height);

  const out = new Uint8ClampedArray(base.data.length);
  const alpha = Math.max(0, Math.min(1, opacity / 100));

  for (let i = 0; i < base.data.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const a = base.data[i + c] / 255;
      const b = alignedOverlay.data[i + c] / 255;
      let blended = b;
      if (mode === 'multiply') {
        blended = a * b;
      } else if (mode === 'screen') {
        blended = 1 - (1 - a) * (1 - b);
      } else if (mode === 'overlay') {
        blended = a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
      } else if (mode === 'difference') {
        blended = Math.abs(a - b);
      }
      out[i + c] = clampByte((a * (1 - alpha) + blended * alpha) * 255);
    }
    out[i + 3] = base.data[i + 3];
  }

  return { width: base.width, height: base.height, data: out };
}
