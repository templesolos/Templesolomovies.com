import { resolveApiUrl } from '../services/cloudinary';

export type EnhancerPresetId =
  | 'ultra-hd'
  | 'poster'
  | 'portrait'
  | 'low-light'
  | 'vintage'
  | 'document';

export type EnhancerOutputFormat = 'image/png' | 'image/webp' | 'image/jpeg';

export interface EnhancerSettings {
  preset: EnhancerPresetId;
  scale: 1 | 2 | 3 | 4;
  sharpness: number; // 0 - 100
  denoise: number; // 0 - 100
  clarity: number; // 0 - 100
  autoLevels: number; // 0 - 100
  shadows: number; // 0 - 100
  highlights: number; // 0 - 100
  vibrance: number; // -20 - 60
  warmth: number; // -30 - 30
  autoBalance: boolean;
  outputFormat: EnhancerOutputFormat;
}

export interface EnhancerPresetConfig {
  id: EnhancerPresetId;
  label: string;
  tag: string;
  description: string;
  settings: Omit<EnhancerSettings, 'preset' | 'outputFormat'>;
}

export interface EnhancerHistogram {
  luma: number[]; // 64 bins normalized 0..1
  red: number[];
  green: number[];
  blue: number[];
}

export interface EnhancerProgress {
  percent: number;
  stage: string;
}

export interface EnhancedImageResult {
  blob: Blob;
  objectUrl: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  effectiveScale: number;
  bytes: number;
  mimeType: EnhancerOutputFormat;
  elapsedMs: number;
  beforeHistogram: EnhancerHistogram;
  afterHistogram: EnhancerHistogram;
}

export const ENHANCER_PRESETS: EnhancerPresetConfig[] = [
  {
    id: 'ultra-hd',
    label: '4K Ultra Restore',
    tag: 'Master',
    description: 'Catmull-Rom super-resolution, scale-adaptive edge reconstruction, and dynamic clarity.',
    settings: {
      scale: 2,
      sharpness: 76,
      denoise: 26,
      clarity: 48,
      autoLevels: 52,
      shadows: 24,
      highlights: 18,
      vibrance: 18,
      warmth: 0,
      autoBalance: true,
    },
  },
  {
    id: 'poster',
    label: 'Cinema Poster HDR',
    tag: 'HDR',
    description: 'Deep theater contrast, crisp typography edges, highlight control, and rich specular color.',
    settings: {
      scale: 2,
      sharpness: 82,
      denoise: 20,
      clarity: 62,
      autoLevels: 64,
      shadows: 30,
      highlights: 26,
      vibrance: 28,
      warmth: 4,
      autoBalance: false,
    },
  },
  {
    id: 'portrait',
    label: 'Portrait & Skin Glow',
    tag: 'Studio',
    description: 'Bilateral skin smoothing paired with crisp eyes, hair detail, and natural warm balance.',
    settings: {
      scale: 2,
      sharpness: 58,
      denoise: 44,
      clarity: 28,
      autoLevels: 38,
      shadows: 34,
      highlights: 24,
      vibrance: 14,
      warmth: 8,
      autoBalance: true,
    },
  },
  {
    id: 'low-light',
    label: 'Low-Light Denoise',
    tag: 'Night',
    description: 'Aggressive chroma & ISO grain removal while lifting crushed shadow detail cleanly.',
    settings: {
      scale: 2,
      sharpness: 54,
      denoise: 78,
      clarity: 40,
      autoLevels: 60,
      shadows: 64,
      highlights: 20,
      vibrance: 20,
      warmth: 2,
      autoBalance: true,
    },
  },
  {
    id: 'vintage',
    label: 'Vintage Film Restore',
    tag: 'Archive',
    description: 'Neutralizes faded color casts, cleans film speckle, and restores crisp archival tones.',
    settings: {
      scale: 2,
      sharpness: 68,
      denoise: 46,
      clarity: 44,
      autoLevels: 76,
      shadows: 36,
      highlights: 28,
      vibrance: 22,
      warmth: -4,
      autoBalance: true,
    },
  },
  {
    id: 'document',
    label: 'Text & Artwork Crisp',
    tag: 'Sharp',
    description: 'Maximum edge precision and high contrast for artwork, UI captures, and fine lettering.',
    settings: {
      scale: 2,
      sharpness: 92,
      denoise: 14,
      clarity: 54,
      autoLevels: 72,
      shadows: 12,
      highlights: 16,
      vibrance: 6,
      warmth: 0,
      autoBalance: false,
    },
  },
];

export const DEFAULT_ENHANCER_SETTINGS: EnhancerSettings = {
  preset: 'ultra-hd',
  ...ENHANCER_PRESETS[0].settings,
  outputFormat: 'image/png',
};

const MAX_OUTPUT_DIMENSION = 4096;
const MAX_OUTPUT_PIXELS = 16_777_216; // Safe limit across iOS Safari & Desktop Chromium

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return v | 0;
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('Enhancement cancelled.');
  }
}

async function blobToSourceCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, bitmap.width);
      canvas.height = Math.max(1, bitmap.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        bitmap.close();
        throw new Error('Canvas 2D context is unavailable on this device.');
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return canvas;
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap rejects SVG or exotic formats
    }
  }

  const objUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Could not decode this image file. Try JPG, PNG, or WEBP.'));
      el.src = objUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth || img.width);
    canvas.height = Math.max(1, img.naturalHeight || img.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D context is unavailable on this device.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

function isRemoteHttpUrl(srcUrl: string): boolean {
  if (!/^https?:\/\//i.test(srcUrl)) return false;
  if (typeof window === 'undefined') return true;
  try {
    return new URL(srcUrl).origin !== window.location.origin;
  } catch {
    return true;
  }
}

/**
 * Decodes any local blob/data URL, same-origin asset, CORS URL, or remote URL (via /api/image-proxy)
 * into a crisp, non-tainted HTMLCanvasElement ready for pixel DSP.
 */
export async function decodeSourceToCanvas(
  source: string | Blob,
  signal?: AbortSignal
): Promise<HTMLCanvasElement> {
  throwIfAborted(signal);

  if (source instanceof Blob) {
    return blobToSourceCanvas(source);
  }

  // 1. Direct fetch works for blob:, data:, same-origin assets, and CORS-enabled CDNs (Cloudinary, etc.)
  try {
    const resp = await fetch(source, {
      mode: isRemoteHttpUrl(source) ? 'cors' : 'same-origin',
      signal,
    });
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob.size > 0) {
        return await blobToSourceCanvas(blob);
      }
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // 2. Fallback to same-origin backend proxy for remote URLs lacking Access-Control-Allow-Origin
  if (isRemoteHttpUrl(source)) {
    const proxyUrl = resolveApiUrl(`/api/image-proxy?url=${encodeURIComponent(source)}`);
    const resp = await fetch(proxyUrl, { signal });
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob.size > 0) {
        return await blobToSourceCanvas(blob);
      }
    }
  }

  // 3. Last resort HTMLImageElement decode
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    if (isRemoteHttpUrl(source)) {
      el.crossOrigin = 'anonymous';
    }
    el.onload = () => resolve(el);
    el.onerror = () =>
      reject(new Error('Could not load this image for enhancement. Try uploading the image file directly.'));
    el.src = source;
  });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, img.naturalWidth || img.width);
  canvas.height = Math.max(1, img.naturalHeight || img.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function computeSafeTargetDimensions(
  srcW: number,
  srcH: number,
  requestedScale: number
): { targetW: number; targetH: number; effectiveScale: number } {
  const rawW = Math.max(1, Math.round(srcW * requestedScale));
  const rawH = Math.max(1, Math.round(srcH * requestedScale));
  const maxSide = Math.max(rawW, rawH);
  const dimFit = maxSide > MAX_OUTPUT_DIMENSION ? MAX_OUTPUT_DIMENSION / maxSide : 1;
  const area = rawW * dimFit * (rawH * dimFit);
  const areaFit = area > MAX_OUTPUT_PIXELS ? Math.sqrt(MAX_OUTPUT_PIXELS / area) : 1;
  const totalFit = Math.min(dimFit, areaFit);
  const targetW = Math.max(1, Math.round(rawW * totalFit));
  const targetH = Math.max(1, Math.round(rawH * totalFit));
  const effectiveScale = Number((targetW / srcW).toFixed(2));
  return { targetW, targetH, effectiveScale };
}

/**
 * Fast 256-LUT edge-preserving bilateral denoise & JPEG block cleanup on RGBA buffer.
 */
async function applyFastBilateralDenoise(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number,
  signal?: AbortSignal
): Promise<void> {
  if (strength <= 2 || width < 3 || height < 3) return;
  const src = new Uint8ClampedArray(data);
  const blend = Math.min(0.86, (strength / 100) * 0.8);
  const rangeSigma = 14 + (strength / 100) * 34;
  const invRange2 = -1 / (2 * rangeSigma * rangeSigma);

  // Precomputed Gaussian LUT for intensity diff 0..255 eliminates Math.exp() from inner loop
  const expLut = new Float32Array(256);
  for (let d = 0; d < 256; d += 1) {
    expLut[d] = Math.exp(d * d * invRange2);
  }

  for (let y = 1; y < height - 1; y += 1) {
    if ((y & 127) === 0) {
      throwIfAborted(signal);
      await yieldToMain();
    }
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = (row + x) * 4;
      const cR = src[idx];
      const cG = src[idx + 1];
      const cB = src[idx + 2];
      const cL = (77 * cR + 150 * cG + 29 * cB) >> 8;

      let wSum = 1.0;
      let rSum = cR;
      let gSum = cG;
      let bSum = cB;

      // 8-neighbor cross/diagonal weights unrolled for speed
      for (let dy = -1; dy <= 1; dy += 1) {
        const nRow = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = (nRow + (x + dx)) * 4;
          const nR = src[nIdx];
          const nG = src[nIdx + 1];
          const nB = src[nIdx + 2];
          const nL = (77 * nR + 150 * nG + 29 * nB) >> 8;
          const diff = Math.abs(nL - cL);
          const spatialW = dx === 0 || dy === 0 ? 0.72 : 0.48;
          const w = spatialW * expLut[diff];
          wSum += w;
          rSum += nR * w;
          gSum += nG * w;
          bSum += nB * w;
        }
      }

      data[idx] = clampByte(cR + (rSum / wSum - cR) * blend);
      data[idx + 1] = clampByte(cG + (gSum / wSum - cG) * blend);
      data[idx + 2] = clampByte(cB + (bSum / wSum - cB) * blend);
    }
  }
}

/**
 * Separable Catmull-Rom Bicubic Resampling — preserves crisp edges & micro-textures without
 * the mushy blur of standard browser bilinear upscaling.
 */
async function resampleCatmullRom(
  srcData: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  signal?: AbortSignal,
  onStageProgress?: (fraction: number) => void
): Promise<Uint8ClampedArray> {
  if (srcW === dstW && srcH === dstH) {
    onStageProgress?.(1);
    return new Uint8ClampedArray(srcData);
  }

  // Intermediate horizontal buffer (dstW x srcH, Float32 RGBA)
  const temp = new Float32Array(dstW * srcH * 4);
  const scaleX = srcW / dstW;

  // Precompute X sample indices and cubic weights
  const xIdx0 = new Int32Array(dstW);
  const xIdx1 = new Int32Array(dstW);
  const xIdx2 = new Int32Array(dstW);
  const xIdx3 = new Int32Array(dstW);
  const xW0 = new Float32Array(dstW);
  const xW1 = new Float32Array(dstW);
  const xW2 = new Float32Array(dstW);
  const xW3 = new Float32Array(dstW);

  const clampX = (x: number) => (x < 0 ? 0 : x >= srcW ? srcW - 1 : x);
  const clampY = (y: number) => (y < 0 ? 0 : y >= srcH ? srcH - 1 : y);

  for (let dx = 0; dx < dstW; dx += 1) {
    const gx = (dx + 0.5) * scaleX - 0.5;
    const ix = Math.floor(gx);
    const t = gx - ix;
    const t2 = t * t;
    const t3 = t2 * t;
    xIdx0[dx] = clampX(ix - 1);
    xIdx1[dx] = clampX(ix);
    xIdx2[dx] = clampX(ix + 1);
    xIdx3[dx] = clampX(ix + 2);
    // Catmull-Rom weights (a = -0.5)
    xW0[dx] = -0.5 * t3 + t2 - 0.5 * t;
    xW1[dx] = 1.5 * t3 - 2.5 * t2 + 1.0;
    xW2[dx] = -1.5 * t3 + 2.0 * t2 + 0.5 * t;
    xW3[dx] = 0.5 * t3 - 0.5 * t2;
  }

  for (let sy = 0; sy < srcH; sy += 1) {
    if ((sy & 63) === 0) {
      throwIfAborted(signal);
      onStageProgress?.((sy / srcH) * 0.5);
      await yieldToMain();
    }
    const srcRow = sy * srcW;
    const dstRow = sy * dstW;
    for (let dx = 0; dx < dstW; dx += 1) {
      const i0 = (srcRow + xIdx0[dx]) * 4;
      const i1 = (srcRow + xIdx1[dx]) * 4;
      const i2 = (srcRow + xIdx2[dx]) * 4;
      const i3 = (srcRow + xIdx3[dx]) * 4;
      const w0 = xW0[dx];
      const w1 = xW1[dx];
      const w2 = xW2[dx];
      const w3 = xW3[dx];

      const outIdx = (dstRow + dx) * 4;
      temp[outIdx] = srcData[i0] * w0 + srcData[i1] * w1 + srcData[i2] * w2 + srcData[i3] * w3;
      temp[outIdx + 1] =
        srcData[i0 + 1] * w0 + srcData[i1 + 1] * w1 + srcData[i2 + 1] * w2 + srcData[i3 + 1] * w3;
      temp[outIdx + 2] =
        srcData[i0 + 2] * w0 + srcData[i1 + 2] * w1 + srcData[i2 + 2] * w2 + srcData[i3 + 2] * w3;
      temp[outIdx + 3] =
        srcData[i0 + 3] * w0 + srcData[i1 + 3] * w1 + srcData[i2 + 3] * w2 + srcData[i3 + 3] * w3;
    }
  }

  // Vertical pass into final Uint8ClampedArray (dstW x dstH)
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleY = srcH / dstH;

  for (let dy = 0; dy < dstH; dy += 1) {
    if ((dy & 63) === 0) {
      throwIfAborted(signal);
      onStageProgress?.(0.5 + (dy / dstH) * 0.5);
      await yieldToMain();
    }
    const gy = (dy + 0.5) * scaleY - 0.5;
    const iy = Math.floor(gy);
    const t = gy - iy;
    const t2 = t * t;
    const t3 = t2 * t;

    const r0 = clampY(iy - 1) * dstW;
    const r1 = clampY(iy) * dstW;
    const r2 = clampY(iy + 1) * dstW;
    const r3 = clampY(iy + 2) * dstW;

    const w0 = -0.5 * t3 + t2 - 0.5 * t;
    const w1 = 1.5 * t3 - 2.5 * t2 + 1.0;
    const w2 = -1.5 * t3 + 2.0 * t2 + 0.5 * t;
    const w3 = 0.5 * t3 - 0.5 * t2;

    const outRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx += 1) {
      const k = dx * 4;
      const i0 = r0 * 4 + k;
      const i1 = r1 * 4 + k;
      const i2 = r2 * 4 + k;
      const i3 = r3 * 4 + k;
      const o = (outRow + dx) * 4;

      out[o] = clampByte(temp[i0] * w0 + temp[i1] * w1 + temp[i2] * w2 + temp[i3] * w3);
      out[o + 1] = clampByte(
        temp[i0 + 1] * w0 + temp[i1 + 1] * w1 + temp[i2 + 1] * w2 + temp[i3 + 1] * w3
      );
      out[o + 2] = clampByte(
        temp[i0 + 2] * w0 + temp[i1 + 2] * w1 + temp[i2 + 2] * w2 + temp[i3 + 2] * w3
      );
      out[o + 3] = clampByte(
        temp[i0 + 3] * w0 + temp[i1 + 3] * w1 + temp[i2 + 3] * w2 + temp[i3 + 3] * w3
      );
    }
  }

  onStageProgress?.(1);
  return out;
}

/**
 * O(N) sliding-window separable box blur on Float32 luma buffer — works at ANY radius in constant time per pixel!
 */
function fastBoxBlurLumaRadius(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const r = Math.max(1, Math.round(radius));
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const invWindow = 1 / (r * 2 + 1);

  // Horizontal sliding window
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = src[row] * (r + 1);
    for (let k = 1; k <= r; k += 1) {
      sum += src[row + Math.min(width - 1, k)];
    }
    for (let x = 0; x < width; x += 1) {
      tmp[row + x] = sum * invWindow;
      const removeIdx = row + Math.max(0, x - r);
      const addIdx = row + Math.min(width - 1, x + r + 1);
      sum += src[addIdx] - src[removeIdx];
    }
  }

  // Vertical sliding window
  for (let x = 0; x < width; x += 1) {
    let sum = tmp[x] * (r + 1);
    for (let k = 1; k <= r; k += 1) {
      sum += tmp[Math.min(height - 1, k) * width + x];
    }
    for (let y = 0; y < height; y += 1) {
      dst[y * width + x] = sum * invWindow;
      const removeY = Math.max(0, y - r) * width + x;
      const addY = Math.min(height - 1, y + r + 1) * width + x;
      sum += tmp[addY] - tmp[removeY];
    }
  }

  return dst;
}

/**
 * 2-pass separable triangle blur approximates a smooth Gaussian at arbitrary scale-aware radius.
 */
function smoothGaussianLuma(
  src: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const first = fastBoxBlurLumaRadius(src, width, height, radius);
  return fastBoxBlurLumaRadius(first, width, height, Math.max(1, Math.round(radius * 0.75)));
}

function buildHistogramFromRgba(data: Uint8ClampedArray): EnhancerHistogram {
  const bins = 64;
  const luma = new Array<number>(bins).fill(0);
  const red = new Array<number>(bins).fill(0);
  const green = new Array<number>(bins).fill(0);
  const blue = new Array<number>(bins).fill(0);

  // Stride sample large buffers for instant telemetry
  const stepPixels = Math.max(1, Math.floor(data.length / 4 / 120_000));
  const stepBytes = stepPixels * 4;

  for (let i = 0; i < data.length; i += stepBytes) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = (77 * r + 150 * g + 29 * b) >> 8;
    red[r >> 2] += 1;
    green[g >> 2] += 1;
    blue[b >> 2] += 1;
    luma[y >> 2] += 1;
  }

  let peak = 1;
  for (let b = 1; b < bins - 1; b += 1) {
    if (luma[b] > peak) peak = luma[b];
    if (red[b] > peak) peak = red[b];
    if (green[b] > peak) peak = green[b];
    if (blue[b] > peak) peak = blue[b];
  }
  peak = Math.max(peak, luma[0] * 0.45, luma[bins - 1] * 0.45, 1);

  for (let b = 0; b < bins; b += 1) {
    luma[b] = Math.min(1, luma[b] / peak);
    red[b] = Math.min(1, red[b] / peak);
    green[b] = Math.min(1, green[b] / peak);
    blue[b] = Math.min(1, blue[b] / peak);
  }

  return { luma, red, green, blue };
}

/**
 * Inspects an image's dynamic range, average brightness, and edge density to choose ideal Auto Master HD settings.
 */
export async function analyzeAutoMasterSettings(
  source: string | Blob,
  currentFormat: EnhancerOutputFormat = 'image/png',
  signal?: AbortSignal
): Promise<EnhancerSettings> {
  const canvas = await decodeSourceToCanvas(source, signal);
  throwIfAborted(signal);

  const thumbSize = 240;
  const ratio = Math.min(1, thumbSize / Math.max(canvas.width, canvas.height));
  const w = Math.max(8, Math.round(canvas.width * ratio));
  const h = Math.max(8, Math.round(canvas.height * ratio));
  const thumb = document.createElement('canvas');
  thumb.width = w;
  thumb.height = h;
  const ctx = thumb.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { ...DEFAULT_ENHANCER_SETTINGS, outputFormat: currentFormat };

  ctx.drawImage(canvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const pxCount = w * h;

  let lumaSum = 0;
  let darkCount = 0;
  let brightCount = 0;
  let satSum = 0;
  const hist = new Uint32Array(256);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    lumaSum += y;
    if (y < 60) darkCount += 1;
    if (y > 210) brightCount += 1;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    satSum += maxC > 0 ? (maxC - minC) / maxC : 0;
    hist[clampByte(Math.round(y))] += 1;
  }

  const meanLuma = lumaSum / pxCount;
  const darkRatio = darkCount / pxCount;
  const brightRatio = brightCount / pxCount;
  const meanSat = satSum / pxCount;

  // Dynamic contrast span
  let p2 = 0;
  let p98 = 255;
  let acc = 0;
  const clip = Math.floor(pxCount * 0.02);
  for (let b = 0; b < 256; b += 1) {
    acc += hist[b];
    if (acc >= clip) {
      p2 = b;
      break;
    }
  }
  acc = 0;
  for (let b = 255; b >= 0; b -= 1) {
    acc += hist[b];
    if (acc >= clip) {
      p98 = b;
      break;
    }
  }
  const range = Math.max(20, p98 - p2);
  const needsContrast = range < 190;
  const isLowLight = meanLuma < 86 || darkRatio > 0.48;
  const maxOrigDim = Math.max(canvas.width, canvas.height);

  return {
    preset: isLowLight ? 'low-light' : 'ultra-hd',
    scale: maxOrigDim <= 720 ? 3 : 2,
    sharpness: isLowLight ? 64 : 78,
    denoise: isLowLight ? 62 : maxOrigDim < 900 ? 32 : 22,
    clarity: needsContrast ? 54 : 44,
    autoLevels: needsContrast ? 68 : 42,
    shadows: isLowLight ? 58 : darkRatio > 0.28 ? 34 : 18,
    highlights: brightRatio > 0.16 ? 34 : 18,
    vibrance: meanSat < 0.22 ? 26 : 14,
    warmth: 0,
    autoBalance: true,
    outputFormat: currentFormat,
  };
}

export async function enhanceImageWithDsp(
  source: string | Blob,
  settings: EnhancerSettings,
  signal?: AbortSignal,
  onProgress?: (progress: EnhancerProgress) => void
): Promise<EnhancedImageResult> {
  const startedAt = performance.now();
  onProgress?.({ percent: 6, stage: 'Decoding source pixels...' });

  const srcCanvas = await decodeSourceToCanvas(source, signal);
  throwIfAborted(signal);

  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('Canvas 2D context is unavailable.');

  const srcW = srcCanvas.width;
  const srcH = srcCanvas.height;
  const srcImageData = srcCtx.getImageData(0, 0, srcW, srcH);
  const workingSrc = new Uint8ClampedArray(srcImageData.data);
  const beforeHistogram = buildHistogramFromRgba(workingSrc);

  // Stage 1: Clean compression artifacts & ISO grain at native resolution BEFORE upscaling
  if (settings.denoise > 2) {
    onProgress?.({ percent: 16, stage: 'Removing noise & compression blocks...' });
    await applyFastBilateralDenoise(workingSrc, srcW, srcH, settings.denoise, signal);
    throwIfAborted(signal);
  }

  // Stage 2: Catmull-Rom Super-Resolution Upscale
  const { targetW, targetH, effectiveScale } = computeSafeTargetDimensions(
    srcW,
    srcH,
    settings.scale
  );

  onProgress?.({
    percent: 28,
    stage:
      effectiveScale > 1.05
        ? `Super-resolving ${srcW}×${srcH} → ${targetW}×${targetH}...`
        : 'Preparing native-resolution buffer...',
  });

  const data = await resampleCatmullRom(
    workingSrc,
    srcW,
    srcH,
    targetW,
    targetH,
    signal,
    (frac) => {
      onProgress?.({
        percent: Math.round(28 + frac * 30),
        stage:
          effectiveScale > 1.05
            ? `Catmull-Rom upscaling to ${targetW}×${targetH}...`
            : 'Preparing native-resolution buffer...',
      });
    }
  );
  throwIfAborted(signal);

  const pixelCount = targetW * targetH;

  // Stage 3: Build luminance channel, color cast stats, and 0.4%-99.6% tonal histogram
  onProgress?.({ percent: 62, stage: 'Analyzing tonal curve & edge structure...' });
  const luma = new Float32Array(pixelCount);
  const hist = new Uint32Array(256);
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[p] = y;
    hist[clampByte(Math.round(y))] += 1;
    rSum += r;
    gSum += g;
    bSum += b;
  }

  // Subtle gray-world auto white balance gains (clamped ±15% to preserve natural mood)
  let wbR = 1;
  let wbG = 1;
  let wbB = 1;
  if (settings.autoBalance && pixelCount > 0) {
    const avgR = rSum / pixelCount;
    const avgG = gSum / pixelCount;
    const avgB = bSum / pixelCount;
    const avgGray = (avgR + avgG + avgB) / 3;
    if (avgR > 8 && avgG > 8 && avgB > 8) {
      wbR = 1 + (Math.max(0.85, Math.min(1.15, avgGray / avgR)) - 1) * 0.52;
      wbG = 1 + (Math.max(0.85, Math.min(1.15, avgGray / avgG)) - 1) * 0.52;
      wbB = 1 + (Math.max(0.85, Math.min(1.15, avgGray / avgB)) - 1) * 0.52;
    }
  }

  let lowBound = 0;
  let highBound = 255;
  if (settings.autoLevels > 0) {
    const clipCount = Math.floor(pixelCount * 0.004);
    let acc = 0;
    for (let b = 0; b < 256; b += 1) {
      acc += hist[b];
      if (acc >= clipCount) {
        lowBound = b;
        break;
      }
    }
    acc = 0;
    for (let b = 255; b >= 0; b -= 1) {
      acc += hist[b];
      if (acc >= clipCount) {
        highBound = b;
        break;
      }
    }
  }

  const levelSpan = Math.max(20, highBound - lowBound);
  const levelStrength = settings.autoLevels / 100;

  await yieldToMain();
  throwIfAborted(signal);

  // Stage 4: Scale-adaptive multi-radius blur for real edge sharpening + local clarity
  onProgress?.({ percent: 72, stage: 'Reconstructing fine edges & micro-contrast...' });
  const fineRadius = Math.max(1, Math.round(effectiveScale * 1.1));
  const wideRadius = Math.max(4, Math.round(effectiveScale * 4.2));

  const fineBlur =
    settings.sharpness > 0 ? smoothGaussianLuma(luma, targetW, targetH, fineRadius) : luma;

  await yieldToMain();
  throwIfAborted(signal);

  const wideBlur =
    settings.clarity > 0 ? fastBoxBlurLumaRadius(luma, targetW, targetH, wideRadius) : luma;

  await yieldToMain();
  throwIfAborted(signal);

  // Stage 5: Pixel-accurate luminance sharpening, HDR tone curve, shadows/highlights, & color mastering
  onProgress?.({ percent: 84, stage: 'Mastering HDR contrast, shadows & color...' });
  const sharpAmount = (settings.sharpness / 100) * 1.85;
  const clarityAmount = (settings.clarity / 100) * 0.72;
  const shadowLift = (settings.shadows / 100) * 0.62;
  const highlightPull = (settings.highlights / 100) * 0.45;
  const vibranceBoost = settings.vibrance / 100;
  const warmthShift = (settings.warmth / 30) * 14;
  const noiseFloor = 0.35 + (settings.denoise / 100) * 1.15;

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    if ((p & 262143) === 262143) {
      throwIfAborted(signal);
      await yieldToMain();
    }

    let r = data[i] * wbR;
    let g = data[i + 1] * wbG;
    let b = data[i + 2] * wbB;

    const yOrig = luma[p];
    let yNew = yOrig;

    // 5a. Adaptive dynamic levels + subtle filmic S-curve
    if (levelStrength > 0) {
      const stretched = Math.max(0, Math.min(255, ((yOrig - lowBound) / levelSpan) * 255));
      const norm = stretched / 255;
      const sCurve = norm * norm * (3 - 2 * norm);
      const contrasted = stretched * 0.72 + sCurve * 255 * 0.28;
      yNew = yOrig + (contrasted - yOrig) * levelStrength * 0.78;
    }

    // 5b. Shadow recovery (smoothly brightens deep details while leaving true black clean)
    if (shadowLift > 0 && yNew < 128) {
      const t = 1 - yNew / 128;
      yNew += t * t * 52 * shadowLift;
    }

    // 5c. Highlight roll-off protection
    if (highlightPull > 0 && yNew > 175) {
      const t = (yNew - 175) / 80;
      yNew -= t * t * 38 * highlightPull;
    }

    // 5d. Mid-frequency micro-contrast clarity
    if (clarityAmount > 0) {
      const midFreq = yOrig - wideBlur[p];
      yNew += Math.max(-42, Math.min(42, midFreq * clarityAmount));
    }

    // 5e. Scale-adaptive luminance deconvolution with soft-coring (halo-clamped)
    if (sharpAmount > 0) {
      const highFreq = yOrig - fineBlur[p];
      const absHf = Math.abs(highFreq);
      const coring = absHf <= noiseFloor ? absHf / noiseFloor : 1;
      const sharpDelta = Math.max(-52, Math.min(52, highFreq * sharpAmount * coring));
      yNew += sharpDelta;
    }

    // Apply luminance adjustment proportionally so shadow/midtone hues retain natural chroma
    const safeOrig = Math.max(6, yOrig);
    const lumaRatio = yOrig > 24 ? Math.max(0.35, Math.min(2.1, yNew / safeOrig)) : 1;
    if (yOrig > 24) {
      r *= lumaRatio;
      g *= lumaRatio;
      b *= lumaRatio;
    } else {
      const addDelta = Math.max(-36, Math.min(54, yNew - yOrig));
      r += addDelta;
      g += addDelta;
      b += addDelta;
    }

    // 5f. Temperature warmth
    if (warmthShift !== 0) {
      r += warmthShift;
      g += warmthShift * 0.25;
      b -= warmthShift;
    }

    // 5g. Skin-safe vibrance
    if (vibranceBoost !== 0) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const avg = (r + g + b) / 3;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const amt = vibranceBoost * (1 - sat * 0.62);
      r += (r - avg) * amt;
      g += (g - avg) * amt;
      b += (b - avg) * amt;
    }

    data[i] = clampByte(Math.round(r));
    data[i + 1] = clampByte(Math.round(g));
    data[i + 2] = clampByte(Math.round(b));
  }

  throwIfAborted(signal);
  onProgress?.({ percent: 94, stage: 'Encoding ultra-HD master file...' });

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) throw new Error('Canvas 2D context is unavailable.');

  const outImageData = outCtx.createImageData(targetW, targetH);
  outImageData.data.set(data);
  outCtx.putImageData(outImageData, 0, 0);

  const afterHistogram = buildHistogramFromRgba(data);

  const quality =
    settings.outputFormat === 'image/png'
      ? undefined
      : settings.outputFormat === 'image/webp'
      ? 0.96
      : 0.98;

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => {
        if (!b) reject(new Error('Failed to encode enhanced image.'));
        else resolve(b);
      },
      settings.outputFormat,
      quality
    );
  });

  onProgress?.({ percent: 100, stage: 'Master ready' });

  return {
    blob,
    objectUrl: URL.createObjectURL(blob),
    width: targetW,
    height: targetH,
    sourceWidth: srcW,
    sourceHeight: srcH,
    effectiveScale,
    bytes: blob.size,
    mimeType: settings.outputFormat,
    elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
    beforeHistogram,
    afterHistogram,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getExtensionForFormat(mimeType: EnhancerOutputFormat): string {
  if (mimeType === 'image/webp') return 'webp';
  if (mimeType === 'image/jpeg') return 'jpg';
  return 'png';
}
