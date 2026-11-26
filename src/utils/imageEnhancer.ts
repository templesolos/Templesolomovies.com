export type EnhancerPresetId = 'ultra-hd' | 'portrait' | 'low-light' | 'poster' | 'document';
export type EnhancerOutputFormat = 'image/png' | 'image/webp' | 'image/jpeg';

export interface EnhancerSettings {
  preset: EnhancerPresetId;
  scale: 1 | 2 | 4;
  sharpness: number; // 0 - 100
  denoise: number; // 0 - 100
  clarity: number; // 0 - 100
  autoLevels: number; // 0 - 100
  vibrance: number; // -20 - 60
  outputFormat: EnhancerOutputFormat;
}

export interface EnhancerPresetConfig {
  id: EnhancerPresetId;
  label: string;
  description: string;
  settings: Omit<EnhancerSettings, 'preset' | 'outputFormat'>;
}

export interface EnhancedImageResult {
  blob: Blob;
  objectUrl: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  bytes: number;
  mimeType: EnhancerOutputFormat;
  elapsedMs: number;
}

export const ENHANCER_PRESETS: EnhancerPresetConfig[] = [
  {
    id: 'ultra-hd',
    label: '4K Ultra Restore',
    description: 'Progressive 2x/4x upscaling with crisp luminance detail recovery.',
    settings: {
      scale: 2,
      sharpness: 68,
      denoise: 28,
      clarity: 38,
      autoLevels: 45,
      vibrance: 16,
    },
  },
  {
    id: 'portrait',
    label: 'Portrait Crisp HD',
    description: 'Clean skin smoothing, eye sharpness, and natural color warmth.',
    settings: {
      scale: 2,
      sharpness: 52,
      denoise: 42,
      clarity: 22,
      autoLevels: 35,
      vibrance: 12,
    },
  },
  {
    id: 'low-light',
    label: 'Low-Light Denoise',
    description: 'Strips ISO grain and recovers shadow detail without blurring edges.',
    settings: {
      scale: 2,
      sharpness: 46,
      denoise: 74,
      clarity: 32,
      autoLevels: 62,
      vibrance: 18,
    },
  },
  {
    id: 'poster',
    label: 'Cinema Poster HDR',
    description: 'Deep contrast, punchy specular highlights, and rich theater color.',
    settings: {
      scale: 2,
      sharpness: 72,
      denoise: 24,
      clarity: 54,
      autoLevels: 55,
      vibrance: 28,
    },
  },
  {
    id: 'document',
    label: 'Text & Edges Crisp',
    description: 'Maximum edge clarity and clean contrast for screenshots & artwork.',
    settings: {
      scale: 2,
      sharpness: 86,
      denoise: 16,
      clarity: 48,
      autoLevels: 70,
      vibrance: 4,
    },
  },
];

export const DEFAULT_ENHANCER_SETTINGS: EnhancerSettings = {
  preset: 'ultra-hd',
  ...ENHANCER_PRESETS[0].settings,
  outputFormat: 'image/png',
};

const MAX_OUTPUT_DIMENSION = 4096;

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return v | 0;
}

/**
 * Progressive multi-step resampling avoids ringing and blur when upscaling 2x/4x.
 */
function progressiveUpscaleCanvas(
  source: HTMLImageElement,
  targetWidth: number,
  targetHeight: number
): HTMLCanvasElement {
  let curCanvas = document.createElement('canvas');
  curCanvas.width = Math.max(1, source.naturalWidth || source.width);
  curCanvas.height = Math.max(1, source.naturalHeight || source.height);
  const baseCtx = curCanvas.getContext('2d', { willReadFrequently: true });
  if (!baseCtx) throw new Error('Canvas 2D context is unavailable on this device.');
  baseCtx.drawImage(source, 0, 0, curCanvas.width, curCanvas.height);

  while (curCanvas.width < targetWidth || curCanvas.height < targetHeight) {
    const nextW = Math.min(targetWidth, Math.round(curCanvas.width * 1.55));
    const nextH = Math.min(targetHeight, Math.round(curCanvas.height * 1.55));
    const nextCanvas = document.createElement('canvas');
    nextCanvas.width = nextW;
    nextCanvas.height = nextH;
    const nextCtx = nextCanvas.getContext('2d', { willReadFrequently: true });
    if (!nextCtx) break;
    nextCtx.imageSmoothingEnabled = true;
    nextCtx.imageSmoothingQuality = 'high';
    nextCtx.drawImage(curCanvas, 0, 0, nextW, nextH);
    curCanvas = nextCanvas;
    if (nextW === targetWidth && nextH === targetHeight) break;
  }

  if (curCanvas.width !== targetWidth || curCanvas.height !== targetHeight) {
    const finalCanvas = document.createElement('canvas');
    finalCanvas.width = targetWidth;
    finalCanvas.height = targetHeight;
    const finalCtx = finalCanvas.getContext('2d', { willReadFrequently: true });
    if (finalCtx) {
      finalCtx.imageSmoothingEnabled = true;
      finalCtx.imageSmoothingQuality = 'high';
      finalCtx.drawImage(curCanvas, 0, 0, targetWidth, targetHeight);
      curCanvas = finalCanvas;
    }
  }

  return curCanvas;
}

/**
 * Fast separable 3x3 Gaussian blur on a luminance float buffer.
 */
function boxBlurLuma3x3(src: Float32Array, width: number, height: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x + 1 < width ? x + 1 : width - 1;
      tmp[row + x] = (src[row + xm1] + src[row + x] * 2 + src[row + xp1]) * 0.25;
    }
  }

  for (let y = 0; y < height; y += 1) {
    const ym1 = (y > 0 ? y - 1 : 0) * width;
    const y0 = y * width;
    const yp1 = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      dst[y0 + x] = (tmp[ym1 + x] + tmp[y0 + x] * 2 + tmp[yp1 + x]) * 0.25;
    }
  }

  return dst;
}

/**
 * Wider 5-tap separable blur for local micro-contrast clarity.
 */
function wideBlurLuma(src: Float32Array, width: number, height: number): Float32Array {
  const first = boxBlurLuma3x3(src, width, height);
  return boxBlurLuma3x3(first, width, height);
}

/**
 * Fast edge-preserving bilateral filter pass on RGB channels so flat noise smooths while edges stay sharp.
 */
function applyBilateralDenoise(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): void {
  if (strength <= 2) return;
  const src = new Uint8ClampedArray(data);
  const blend = Math.min(0.85, (strength / 100) * 0.78);
  const rangeSigma = 18 + (strength / 100) * 34;
  const invRange2 = -1 / (2 * rangeSigma * rangeSigma);

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = (row + x) * 4;
      const cR = src[idx];
      const cG = src[idx + 1];
      const cB = src[idx + 2];
      const cL = 0.299 * cR + 0.587 * cG + 0.114 * cB;

      let wSum = 1.0;
      let rSum = cR;
      let gSum = cG;
      let bSum = cB;

      for (let dy = -1; dy <= 1; dy += 1) {
        const nRow = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = (nRow + (x + dx)) * 4;
          const nR = src[nIdx];
          const nG = src[nIdx + 1];
          const nB = src[nIdx + 2];
          const nL = 0.299 * nR + 0.587 * nG + 0.114 * nB;
          const diff = nL - cL;
          const spatialW = dx === 0 || dy === 0 ? 0.68 : 0.45;
          const w = spatialW * Math.exp(diff * diff * invRange2);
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

export function loadImageElement(srcUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode this image file. Try JPG, PNG, or WEBP.'));
    img.src = srcUrl;
  });
}

export async function enhanceImageWithDsp(
  sourceUrl: string,
  settings: EnhancerSettings,
  signal?: AbortSignal
): Promise<EnhancedImageResult> {
  const startedAt = performance.now();
  const img = await loadImageElement(sourceUrl);
  if (signal?.aborted) throw new Error('Enhancement cancelled.');

  const srcW = Math.max(1, img.naturalWidth || img.width);
  const srcH = Math.max(1, img.naturalHeight || img.height);

  // Cap upscaled longest dimension to 4096px to guarantee mobile & desktop memory safety
  const rawTargetW = Math.round(srcW * settings.scale);
  const rawTargetH = Math.round(srcH * settings.scale);
  const maxSide = Math.max(rawTargetW, rawTargetH);
  const fitRatio = maxSide > MAX_OUTPUT_DIMENSION ? MAX_OUTPUT_DIMENSION / maxSide : 1;
  const targetW = Math.max(1, Math.round(rawTargetW * fitRatio));
  const targetH = Math.max(1, Math.round(rawTargetH * fitRatio));

  const canvas = progressiveUpscaleCanvas(img, targetW, targetH);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  // Yield briefly so UI remains responsive before pixel math
  await new Promise((r) => setTimeout(r, 12));
  if (signal?.aborted) throw new Error('Enhancement cancelled.');

  const imageData = ctx.getImageData(0, 0, targetW, targetH);
  const data = imageData.data;
  const pixelCount = targetW * targetH;

  // 1. Edge-preserving denoise (removes JPEG block noise & low-light grain cleanly)
  if (settings.denoise > 0) {
    applyBilateralDenoise(data, targetW, targetH, settings.denoise);
  }

  // 2. Build luminance channel & compute 0.5% - 99.5% auto-levels bounds
  const luma = new Float32Array(pixelCount);
  const hist = new Uint32Array(256);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    luma[p] = y;
    hist[clampByte(Math.round(y))] += 1;
  }

  let lowBound = 0;
  let highBound = 255;
  if (settings.autoLevels > 0) {
    const clipCount = Math.floor(pixelCount * 0.005);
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

  const levelSpan = Math.max(24, highBound - lowBound);
  const levelStrength = settings.autoLevels / 100;

  // 3. Luminance-only deconvolution unsharp mask & local micro-contrast clarity
  const fineBlur = settings.sharpness > 0 ? boxBlurLuma3x3(luma, targetW, targetH) : luma;
  const wideBlur = settings.clarity > 0 ? wideBlurLuma(luma, targetW, targetH) : luma;

  const sharpAmount = (settings.sharpness / 100) * 1.35;
  const clarityAmount = (settings.clarity / 100) * 0.48;
  const vibranceBoost = settings.vibrance / 100;

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    let r = data[i];
    let g = data[i + 1];
    let b = data[i + 2];

    const yOrig = luma[p];
    let yNew = yOrig;

    // Auto-levels dynamic range lift
    if (levelStrength > 0) {
      const stretched = Math.max(0, Math.min(255, ((yOrig - lowBound) / levelSpan) * 255));
      yNew = yOrig + (stretched - yOrig) * levelStrength * 0.72;
    }

    // Local clarity micro-contrast
    if (clarityAmount > 0) {
      const midFreq = yOrig - wideBlur[p];
      yNew += midFreq * clarityAmount;
    }

    // Luminance unsharp deconvolution (correlate against soft edge threshold to avoid sharpening flat noise)
    if (sharpAmount > 0) {
      const highFreq = yOrig - fineBlur[p];
      if (Math.abs(highFreq) > 1.8) {
        yNew += highFreq * sharpAmount;
      }
    }

    const deltaY = Math.max(-96, Math.min(96, yNew - yOrig));
    r += deltaY;
    g += deltaY;
    b += deltaY;

    // Smart vibrance (lifts muted colors while protecting already-saturated hues & skin tones)
    if (vibranceBoost !== 0) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const avg = (r + g + b) / 3;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const amt = vibranceBoost * (1 - sat * 0.65);
      r += (r - avg) * amt;
      g += (g - avg) * amt;
      b += (b - avg) * amt;
    }

    data[i] = clampByte(Math.round(r));
    data[i + 1] = clampByte(Math.round(g));
    data[i + 2] = clampByte(Math.round(b));
  }

  ctx.putImageData(imageData, 0, 0);

  if (signal?.aborted) throw new Error('Enhancement cancelled.');

  const quality =
    settings.outputFormat === 'image/png'
      ? undefined
      : settings.outputFormat === 'image/webp'
      ? 0.96
      : 0.98;

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) reject(new Error('Failed to encode enhanced image.'));
        else resolve(b);
      },
      settings.outputFormat,
      quality
    );
  });

  return {
    blob,
    objectUrl: URL.createObjectURL(blob),
    width: targetW,
    height: targetH,
    sourceWidth: srcW,
    sourceHeight: srcH,
    bytes: blob.size,
    mimeType: settings.outputFormat,
    elapsedMs: Math.max(1, Math.round(performance.now() - startedAt)),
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
