import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowLeft,
  Check,
  ClipboardCopy,
  Columns2,
  Copy,
  Download,
  Eye,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getOptimizedPosterUrl } from '../services/cloudinary';
import type { Movie } from '../types/cinema';
import {
  analyzeAutoMasterSettings,
  DEFAULT_ENHANCER_SETTINGS,
  ENHANCER_PRESETS,
  enhanceImageWithDsp,
  formatBytesCompact,
  getExtensionForFormat,
  type EnhancedImageResult,
  type EnhancerHistogram,
  type EnhancerOutputFormat,
  type EnhancerPresetId,
  type EnhancerProgress,
  type EnhancerSettings,
} from '../utils/imageEnhancer';
import sampleMidnightImg from '../assets/images/hero_midnight_meridian_1794734028437.jpg';
import sampleOrbitalImg from '../assets/images/poster_orbital_drift_1794734028947.jpg';
import sampleHarborImg from '../assets/images/poster_golden_harbor_1794734029335.jpg';
import sampleSolsticeImg from '../assets/images/december_solstice_crest_1796253680111.jpg';

interface ImageEnhancerStudioProps {
  movies?: Movie[];
  onBackToCinema?: () => void;
}

type CompareMode = 'split' | 'side-by-side' | 'enhanced';
type ZoomLevel = 1 | 1.75 | 2.75;

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const BUILTIN_SHOWCASE_SAMPLES: Array<{ id: string; title: string; url: string }> = [
  { id: 'sample-midnight', title: 'Midnight Meridian', url: sampleMidnightImg },
  { id: 'sample-orbital', title: 'Orbital Drift', url: sampleOrbitalImg },
  { id: 'sample-harbor', title: 'Golden Harbor', url: sampleHarborImg },
  { id: 'sample-solstice', title: 'Solstice Crest', url: sampleSolsticeImg },
];

function resolveHighResPosterSource(url: string): string {
  if (!url) return url;
  if (url.includes('res.cloudinary.com') && url.includes('/upload/')) {
    return url.replace('/upload/', '/upload/f_auto,q_auto:best,w_1600,c_limit/');
  }
  return url;
}

function HistogramScope({
  before,
  after,
}: {
  before?: EnhancerHistogram;
  after?: EnhancerHistogram;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle darkroom scope grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 1; x < 4; x += 1) {
      const gx = (w / 4) * x;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let y = 1; y < 3; y += 1) {
      const gy = (h / 3) * y;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const drawCurve = (
      bins: number[] | undefined,
      stroke: string,
      fill?: string,
      dashed = false
    ) => {
      if (!bins || bins.length === 0) return;
      ctx.save();
      if (dashed) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      const n = bins.length;
      for (let i = 0; i < n; i += 1) {
        const px = (i / (n - 1)) * w;
        const py = h - Math.max(0, Math.min(1, bins[i])) * (h - 6) - 2;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      if (fill) {
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.restore();
    };

    if (before) {
      drawCurve(before.luma, 'rgba(161, 161, 170, 0.42)', 'rgba(161, 161, 170, 0.08)', true);
    }
    if (after) {
      drawCurve(after.red, 'rgba(244, 63, 94, 0.45)');
      drawCurve(after.green, 'rgba(52, 211, 153, 0.45)');
      drawCurve(after.blue, 'rgba(56, 189, 248, 0.5)');
      drawCurve(after.luma, 'rgba(245, 197, 99, 0.92)', 'rgba(230, 169, 60, 0.14)');
    }
  }, [before, after]);

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#060609] p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
          Luminance &amp; RGB Scope
        </span>
        <div className="flex items-center gap-2.5 font-mono text-[9px] uppercase tracking-wider text-[#71717A]">
          <span className="text-[#A1A1AA]">Dashed: Before</span>
          <span className="text-[#F5C563]">Gold: Master</span>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        width={320}
        height={84}
        className="h-[74px] w-full rounded-lg bg-[#040406]"
        aria-label="Luminance and RGB histogram scope"
      />
    </div>
  );
}

export function ImageEnhancerStudio({
  movies = [],
  onBackToCinema,
}: ImageEnhancerStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const splitStageRef = useRef<HTMLDivElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const objectUrlsToRevokeRef = useRef<string[]>([]);
  const lastRunSourceRef = useRef<string | null>(null);

  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState<string>('temple-master');
  const [sourceBytes, setSourceBytes] = useState<number>(0);
  const [settings, setSettings] = useState<EnhancerSettings>(DEFAULT_ENHANCER_SETTINGS);
  const [result, setResult] = useState<EnhancedImageResult | null>(null);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isAnalyzingAuto, setIsAnalyzingAuto] = useState(false);
  const [progress, setProgress] = useState<EnhancerProgress>({ percent: 0, stage: '' });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [compareMode, setCompareMode] = useState<CompareMode>('split');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [peekOriginal, setPeekOriginal] = useState(false);
  const [zoomLevel, setZoomLevel] = useState<ZoomLevel>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);

  const [downloadedNotice, setDownloadedNotice] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const registerTempUrl = useCallback((url: string) => {
    if (url.startsWith('blob:')) {
      objectUrlsToRevokeRef.current.push(url);
    }
  }, []);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      for (const u of objectUrlsToRevokeRef.current) {
        URL.revokeObjectURL(u);
      }
      objectUrlsToRevokeRef.current = [];
    };
  }, []);

  const catalogPosterCandidates = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; title: string; posterUrl: string; thumbUrl: string }> = [];
    for (const m of movies) {
      if (!m.posterUrl || m.posterUrl.startsWith('data:')) continue;
      if (seen.has(m.posterUrl)) continue;
      seen.add(m.posterUrl);
      list.push({
        id: m.id,
        title: m.title,
        posterUrl: resolveHighResPosterSource(m.posterUrl),
        thumbUrl: getOptimizedPosterUrl(m.posterUrl, 160),
      });
      if (list.length >= 8) break;
    }
    return list;
  }, [movies]);

  const runEnhancement = useCallback(
    async (targetSource: string, nextSettings: EnhancerSettings) => {
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;

      setIsEnhancing(true);
      setErrorMsg(null);
      setProgress({ percent: 4, stage: 'Initializing mastering pipeline...' });

      try {
        const enhanced = await enhanceImageWithDsp(
          targetSource,
          nextSettings,
          controller.signal,
          (prog) => {
            if (!controller.signal.aborted) {
              setProgress(prog);
            }
          }
        );
        if (controller.signal.aborted) {
          URL.revokeObjectURL(enhanced.objectUrl);
          return;
        }
        registerTempUrl(enhanced.objectUrl);
        setResult((prev) => {
          if (prev?.objectUrl && prev.objectUrl !== enhanced.objectUrl) {
            URL.revokeObjectURL(prev.objectUrl);
          }
          return enhanced;
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Could not enhance this image. Try uploading a JPG, PNG, or WEBP file directly.'
        );
      } finally {
        if (activeAbortRef.current === controller) {
          setIsEnhancing(false);
        }
      }
    },
    [registerTempUrl]
  );

  // Instant trigger when loading a new image; gentle debounce when scrubbing sliders
  useEffect(() => {
    if (!sourceUrl) return;
    const isNewSource = lastRunSourceRef.current !== sourceUrl;
    lastRunSourceRef.current = sourceUrl;
    const delayMs = isNewSource ? 16 : 150;
    const timer = window.setTimeout(() => {
      void runEnhancement(sourceUrl, settings);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [sourceUrl, settings, runEnhancement]);

  const loadFileIntoStudio = useCallback(
    (file: File | null | undefined) => {
      if (!file) return;
      if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i.test(file.name)) {
        setErrorMsg('Please select a valid image file (JPG, PNG, WEBP, AVIF, BMP).');
        return;
      }
      if (file.size > MAX_UPLOAD_BYTES) {
        setErrorMsg('Image exceeds 25 MB limit. Choose an image under 25 MB.');
        return;
      }

      const blobUrl = URL.createObjectURL(file);
      registerTempUrl(blobUrl);
      const base = (file.name || 'temple-image')
        .replace(/\.[^/.]+$/, '')
        .replace(/[^a-z0-9-_]+/gi, '-')
        .replace(/^-|-$/g, '');
      setSourceName(base || 'temple-image');
      setSourceBytes(file.size);
      setResult(null);
      setZoomLevel(1);
      setPanOffset({ x: 0, y: 0 });
      setErrorMsg(null);
      setSourceUrl(blobUrl);
    },
    [registerTempUrl]
  );

  const handleLoadImageUrl = useCallback((url: string, title: string) => {
    const cleanName = title.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    setSourceName(cleanName || 'cinema-master');
    setSourceBytes(0);
    setResult(null);
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
    setErrorMsg(null);
    setSourceUrl(url);
  }, []);

  // Support Ctrl+V / Cmd+V clipboard image paste anywhere inside Studio
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            loadFileIntoStudio(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [loadFileIntoStudio]);

  // Hold Spacebar to peek original while viewing enhanced/split
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' && sourceUrl) {
        e.preventDefault();
        setPeekOriginal(true);
      } else if (e.key === 'ArrowLeft' && compareMode === 'split' && sourceUrl) {
        setSplitPct((p) => Math.max(4, p - 3));
      } else if (e.key === 'ArrowRight' && compareMode === 'split' && sourceUrl) {
        setSplitPct((p) => Math.min(96, p + 3));
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setPeekOriginal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [sourceUrl, compareMode]);

  const handlePasteButtonClick = async () => {
    try {
      if (!navigator.clipboard?.read) {
        setErrorMsg('Clipboard image paste is unavailable here — press Ctrl+V or choose a file.');
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = imgType.split('/')[1] || 'png';
          loadFileIntoStudio(new File([blob], `clipboard.${ext}`, { type: imgType }));
          return;
        }
      }
      setErrorMsg('No image found in clipboard. Copy an image first or upload a file.');
    } catch {
      setErrorMsg('Clipboard access denied — press Ctrl+V or upload an image file.');
    }
  };

  const handleAutoMaster = async () => {
    if (!sourceUrl || isAnalyzingAuto) return;
    setIsAnalyzingAuto(true);
    setErrorMsg(null);
    try {
      const suggested = await analyzeAutoMasterSettings(sourceUrl, settings.outputFormat);
      setSettings(suggested);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Auto analysis could not inspect this image.'
      );
    } finally {
      setIsAnalyzingAuto(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) loadFileIntoStudio(dropped);
  };

  const applyPreset = (presetId: EnhancerPresetId) => {
    const found = ENHANCER_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setSettings((prev) => ({
      ...prev,
      preset: found.id,
      ...found.settings,
    }));
  };

  const handleDownloadEnhanced = () => {
    if (!result) return;
    const ext = getExtensionForFormat(result.mimeType);
    const filename = `${sourceName}-hd-${result.width}x${result.height}.${ext}`;
    const link = document.createElement('a');
    link.href = result.objectUrl;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setDownloadedNotice(true);
    window.setTimeout(() => setDownloadedNotice(false), 2200);
  };

  const handleCopyEnhancedToClipboard = async () => {
    if (!result || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      setErrorMsg('Direct clipboard copy is not supported in this browser — use Download HD.');
      return;
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ [result.blob.type]: result.blob })]);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2200);
    } catch {
      setErrorMsg('Could not copy image to clipboard — click Download HD to save it.');
    }
  };

  const updateSplitFromPointer = (clientX: number) => {
    const stage = splitStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(3, Math.min(97, pct)));
  };

  const cycleZoom = () => {
    setZoomLevel((prev) => {
      const next: ZoomLevel = prev === 1 ? 1.75 : prev === 1.75 ? 2.75 : 1;
      if (next === 1) setPanOffset({ x: 0, y: 0 });
      return next;
    });
  };

  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (zoomLevel > 1 && e.shiftKey) {
      setIsPanning(true);
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        origX: panOffset.x,
        origY: panOffset.y,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    setIsDraggingSplit(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromPointer(e.clientX);
  };

  const handleStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isPanning && panStartRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      setPanOffset({
        x: Math.max(-280, Math.min(280, panStartRef.current.origX + dx)),
        y: Math.max(-240, Math.min(240, panStartRef.current.origY + dy)),
      });
      return;
    }
    if (isDraggingSplit) {
      updateSplitFromPointer(e.clientX);
    }
  };

  const handleStagePointerUp = () => {
    setIsDraggingSplit(false);
    setIsPanning(false);
    panStartRef.current = null;
  };

  const handleResetSettings = () => {
    setSettings(DEFAULT_ENHANCER_SETTINGS);
    setZoomLevel(1);
    setPanOffset({ x: 0, y: 0 });
  };

  const activePresetMeta =
    ENHANCER_PRESETS.find((p) => p.id === settings.preset) || ENHANCER_PRESETS[0];

  const transformStyle =
    zoomLevel > 1
      ? {
          transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${zoomLevel})`,
          transition: isPanning ? 'none' : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
        }
      : {
          transform: 'none',
          transition: 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
        };

  const pixelMultiplier = result
    ? ((result.width * result.height) / Math.max(1, result.sourceWidth * result.sourceHeight)).toFixed(1)
    : null;

  return (
    <section
      id="image-enhancer"
      aria-labelledby="image-enhancer-heading"
      className="min-h-[84vh] w-full max-w-full bg-[#050507] studio-stage-aura"
    >
      {/* Obsidian Mastering Header */}
      <div className="border-b border-white/[0.08] bg-[#07070B]/90 backdrop-blur-xl">
        <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-[#F5C563] mb-1">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Ultra HD Super-Resolution &amp; HDR Mastering Lab</span>
              </div>
              <h1
                id="image-enhancer-heading"
                className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]"
              >
                Image Enhancer Pro Studio
              </h1>
              <p className="text-xs sm:text-sm text-[#A1A1AA] mt-0.5 max-w-2xl">
                Catmull-Rom 4K upscaling, bilateral de-noising, edge reconstruction, and dynamic HDR tone mastering with live split-wipe inspection.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#111117] px-3.5 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E6A93C]/60 transition-colors cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                <span>{sourceUrl ? 'Replace Image' : 'Upload Image'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handlePasteButtonClick()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-[#111117] px-3.5 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C]/60 hover:text-white transition-colors cursor-pointer"
              >
                <ClipboardCopy className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                <span>Paste</span>
              </button>

              {sourceUrl && (
                <button
                  type="button"
                  disabled={isAnalyzingAuto || isEnhancing}
                  onClick={() => void handleAutoMaster()}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-[#E6A93C]/45 bg-[#E6A93C]/12 px-3.5 py-2 text-xs font-semibold text-[#F5C563] hover:bg-[#E6A93C]/22 disabled:opacity-45 transition-colors cursor-pointer"
                >
                  <Wand2 className={`h-3.5 w-3.5 ${isAnalyzingAuto ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{isAnalyzingAuto ? 'Analyzing...' : 'Auto Master HD'}</span>
                </button>
              )}

              {onBackToCinema && (
                <button
                  type="button"
                  onClick={onBackToCinema}
                  className="min-h-[42px] studio-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back to Cinema</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif,.heic"
        className="hidden"
        onChange={(e) => {
          loadFileIntoStudio(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Main Darkroom Workspace */}
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 Columns: Lightroom Comparison Viewport */}
          <div className="lg:col-span-8 space-y-4">
            {/* Precision Stage Control Bar */}
            <div className="studio-glass flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCompareMode('split')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    compareMode === 'split'
                      ? 'border-[#F5C563] bg-[#E6A93C] text-[#050507]'
                      : 'border-white/[0.08] bg-[#0B0B10] text-[#D4D4D8] hover:border-white/20'
                  }`}
                >
                  <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Split Wipe</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('side-by-side')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    compareMode === 'side-by-side'
                      ? 'border-[#F5C563] bg-[#E6A93C] text-[#050507]'
                      : 'border-white/[0.08] bg-[#0B0B10] text-[#D4D4D8] hover:border-white/20'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Side by Side</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('enhanced')}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    compareMode === 'enhanced'
                      ? 'border-[#F5C563] bg-[#E6A93C] text-[#050507]'
                      : 'border-white/[0.08] bg-[#0B0B10] text-[#D4D4D8] hover:border-white/20'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Master Only</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {sourceUrl && result && (
                  <button
                    type="button"
                    onPointerDown={() => setPeekOriginal(true)}
                    onPointerUp={() => setPeekOriginal(false)}
                    onPointerLeave={() => setPeekOriginal(false)}
                    onPointerCancel={() => setPeekOriginal(false)}
                    title="Press and hold (or hold Spacebar) to inspect the raw original"
                    className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      peekOriginal
                        ? 'border-[#F5C563] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/[0.08] bg-[#0B0B10] text-[#D4D4D8] hover:border-white/20'
                    }`}
                  >
                    <Eye className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                    <span>{peekOriginal ? 'Viewing Original' : 'Hold Original'}</span>
                  </button>
                )}

                {result && (
                  <button
                    type="button"
                    onClick={cycleZoom}
                    title={zoomLevel > 1 ? 'Hold Shift + drag on canvas to pan, or click to cycle zoom' : 'Zoom in to inspect crisp pixel detail'}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B10] px-3 py-1.5 font-mono text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C]/60 cursor-pointer"
                  >
                    {zoomLevel > 1 ? (
                      <>
                        <ZoomOut className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                        <span>{zoomLevel}× Zoom</span>
                      </>
                    ) : (
                      <>
                        <ZoomIn className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                        <span>Inspect Zoom</span>
                      </>
                    )}
                  </button>
                )}

                {result && (
                  <button
                    type="button"
                    disabled={isEnhancing}
                    onClick={handleDownloadEnhanced}
                    className="min-h-[38px] studio-btn-gold inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-bold disabled:opacity-50 cursor-pointer"
                  >
                    {downloadedNotice ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Saved!</span>
                      </>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Download HD</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Viewport Dropzone or Active Mastering Stage */}
            {!sourceUrl ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDrop}
                className={`studio-card rounded-2xl border-2 border-dashed p-6 sm:p-10 transition-colors ${
                  isDraggingFile
                    ? 'border-[#F5C563] bg-[#E6A93C]/10'
                    : 'border-white/[0.12] hover:border-[#E6A93C]/50'
                }`}
              >
                <div
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className="flex min-h-[290px] flex-col items-center justify-center text-center cursor-pointer"
                >
                  <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#E6A93C]/35 bg-[#12121A] text-[#F5C563] shadow-[0_0_32px_rgba(230,169,60,0.16)] mb-5">
                    <ImagePlus className="h-8 w-8" aria-hidden="true" />
                  </div>
                  <h2 className="font-display text-2xl font-bold tracking-tight text-[#FAFAFA]">
                    Drop any photo, press Ctrl+V, or pick a showcase frame
                  </h2>
                  <p className="mt-2 max-w-lg text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                    Zero watermarks, full-resolution lossless export up to 4096px. Automatically strips compression grain, reconstructs crisp edges, and masters HDR light &amp; color.
                  </p>
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                    <span className="studio-btn-gold inline-flex min-h-[44px] items-center gap-2 rounded-xl px-5 py-2.5 text-xs font-bold">
                      <ImagePlus className="h-4 w-4" aria-hidden="true" />
                      <span>Choose Image File</span>
                    </span>
                  </div>
                </div>

                {/* Built-in Showcase Instant Test Strip */}
                <div className="mt-8 border-t border-white/[0.08] pt-5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#A1A1AA] mb-3 text-center">
                    Instant Studio Test Frames — Click to Enhance Immediately
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {BUILTIN_SHOWCASE_SAMPLES.map((sample) => (
                      <button
                        key={sample.id}
                        type="button"
                        onClick={() => handleLoadImageUrl(sample.url, sample.title)}
                        className="group relative overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B0B10] text-left hover:border-[#E6A93C]/70 transition-all cursor-pointer"
                      >
                        <div className="aspect-video w-full overflow-hidden">
                          <img
                            src={sample.url}
                            alt={sample.title}
                            className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        </div>
                        <div className="px-2.5 py-2 flex items-center justify-between gap-1">
                          <span className="text-[11px] font-semibold text-[#E4E4E7] truncate">
                            {sample.title}
                          </span>
                          <Sparkles className="h-3 w-3 shrink-0 text-[#F5C563]" aria-hidden="true" />
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDrop}
                className="relative rounded-2xl border border-white/[0.1] bg-[#040406] overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.72)]"
              >
                {compareMode === 'side-by-side' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
                    <div className="relative flex flex-col items-center justify-center p-3 min-h-[340px] sm:min-h-[470px] overflow-hidden">
                      <span className="self-start mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                        Original Input
                      </span>
                      <div className="flex flex-1 w-full items-center justify-center overflow-hidden">
                        <img
                          src={sourceUrl}
                          alt="Original source"
                          referrerPolicy="no-referrer"
                          style={transformStyle}
                          className="max-h-[490px] w-full object-contain rounded-lg"
                        />
                      </div>
                    </div>
                    <div className="relative flex flex-col items-center justify-center p-3 min-h-[340px] sm:min-h-[470px] overflow-hidden">
                      <span className="self-start mb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-[#F5C563]">
                        Mastered {result ? `${result.effectiveScale}×` : `${settings.scale}×`}
                      </span>
                      <div className="flex flex-1 w-full items-center justify-center overflow-hidden">
                        {result ? (
                          <img
                            src={peekOriginal ? sourceUrl : result.objectUrl}
                            alt="Enhanced high resolution output"
                            style={transformStyle}
                            className="max-h-[490px] w-full object-contain rounded-lg"
                          />
                        ) : (
                          <div className="flex h-64 items-center justify-center text-xs text-[#A1A1AA]">
                            Rendering super-resolution master...
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ) : compareMode === 'enhanced' ? (
                  <div className="relative flex min-h-[380px] sm:min-h-[520px] items-center justify-center p-3 overflow-hidden">
                    <img
                      src={peekOriginal || !result ? sourceUrl : result.objectUrl}
                      alt="Enhanced preview"
                      referrerPolicy="no-referrer"
                      style={transformStyle}
                      className="max-h-[560px] w-full object-contain rounded-lg"
                    />
                    <span className="pointer-events-none absolute left-3.5 top-3.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#F5C563] bg-[#050507]/85 px-2.5 py-1 border border-[#E6A93C]/40 rounded-md">
                      {peekOriginal ? 'Original Preview' : `Mastered · ${result?.effectiveScale ?? settings.scale}×`}
                    </span>
                  </div>
                ) : (
                  <div
                    ref={splitStageRef}
                    onPointerDown={handleStagePointerDown}
                    onPointerMove={handleStagePointerMove}
                    onPointerUp={handleStagePointerUp}
                    onPointerCancel={handleStagePointerUp}
                    className={`relative min-h-[380px] sm:min-h-[520px] w-full select-none overflow-hidden flex items-center justify-center bg-[#040406] ${
                      zoomLevel > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-ew-resize'
                    }`}
                    style={{ touchAction: 'none' }}
                  >
                    {/* Base: Enhanced Master */}
                    <img
                      src={peekOriginal || !result ? sourceUrl : result.objectUrl}
                      alt="Enhanced image"
                      referrerPolicy="no-referrer"
                      draggable={false}
                      style={transformStyle}
                      className="max-h-[560px] w-full object-contain pointer-events-none"
                    />

                    {/* Overlay: Original clipped smoothly */}
                    {!peekOriginal && (
                      <div
                        className="absolute inset-0 flex items-center justify-center pointer-events-none"
                        style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                      >
                        <img
                          src={sourceUrl}
                          alt="Original image"
                          referrerPolicy="no-referrer"
                          draggable={false}
                          style={transformStyle}
                          className="max-h-[560px] w-full object-contain pointer-events-none"
                        />
                      </div>
                    )}

                    {/* Clean Corner Telemetry */}
                    <span className="pointer-events-none absolute left-3.5 top-3.5 border border-white/15 bg-[#050507]/88 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#D4D4D8] rounded-md">
                      Before
                    </span>
                    <span className="pointer-events-none absolute right-3.5 top-3.5 border border-[#E6A93C]/55 bg-[#050507]/88 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#F5C563] rounded-md">
                      After · {result ? `${result.effectiveScale}× HD` : `${settings.scale}×`}
                    </span>

                    {/* Champagne Gold Laser Divider */}
                    {!peekOriginal && (
                      <div
                        className="pointer-events-none absolute inset-y-0 w-[2px] bg-[#F5C563] shadow-[0_0_16px_rgba(245,197,99,0.85)]"
                        style={{ left: `${splitPct}%` }}
                      >
                        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full border-2 border-[#F5C563] bg-[#050507] text-[#F5C563] shadow-[0_0_24px_rgba(0,0,0,0.9)]">
                          <SplitSquareHorizontal className="h-4 w-4" aria-hidden="true" />
                        </div>
                      </div>
                    )}

                    {zoomLevel > 1 && (
                      <span className="pointer-events-none absolute bottom-3 left-3.5 bg-[#050507]/88 border border-white/10 px-2.5 py-1 rounded-md font-mono text-[10px] text-[#A1A1AA]">
                        Shift + Drag to Pan · {zoomLevel}×
                      </span>
                    )}
                  </div>
                )}

                {/* Multi-Stage Live DSP Progress Overlay */}
                {isEnhancing && (
                  <div className="absolute inset-x-0 bottom-3.5 flex justify-center px-4 pointer-events-none">
                    <div className="studio-glass w-full max-w-md rounded-xl border border-[#E6A93C]/50 px-4 py-2.5 shadow-2xl">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="inline-flex items-center gap-2 font-medium text-[#F5C563] truncate">
                          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                          <span className="truncate">{progress.stage || 'Enhancing pixels...'}</span>
                        </span>
                        <span className="font-mono text-[11px] font-bold tabular-nums text-[#FAFAFA]">
                          {progress.percent}%
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#E6A93C] to-[#F5C563] transition-all duration-150"
                          style={{ width: `${Math.max(6, Math.min(100, progress.percent))}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-300">
                {errorMsg}
              </p>
            )}

            {/* Resolution & Optical Telemetry Strip */}
            {result && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="studio-card rounded-xl p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                    Original Input
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#FAFAFA] mt-1">
                    {result.sourceWidth} × {result.sourceHeight}
                  </p>
                  {sourceBytes > 0 && (
                    <p className="font-mono text-[11px] tabular-nums text-[#71717A] mt-0.5">
                      {formatBytesCompact(sourceBytes)}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-[#E6A93C]/45 bg-[#12100B] p-3.5 shadow-[inset_0_1px_0_rgba(245,197,99,0.14)]">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#F5C563]">
                    Enhanced Master
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#F5C563] mt-1">
                    {result.width} × {result.height}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-[#D4D4D8] mt-0.5">
                    {formatBytesCompact(result.bytes)} · {pixelMultiplier}× px
                  </p>
                </div>

                <div className="studio-card rounded-xl p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                    Active Profile
                  </p>
                  <p className="text-xs font-semibold text-[#FAFAFA] mt-1.5 truncate">
                    {activePresetMeta.label}
                  </p>
                  <p className="font-mono text-[10px] text-[#71717A] mt-0.5">
                    {settings.autoBalance ? 'AWB Active' : 'Manual Balance'}
                  </p>
                </div>

                <div className="studio-card rounded-xl p-3.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                    Pipeline Speed
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-emerald-400 mt-1">
                    {result.elapsedMs} ms
                  </p>
                  <p className="font-mono text-[10px] text-[#71717A] mt-0.5">
                    {getExtensionForFormat(result.mimeType).toUpperCase()} Lossless DSP
                  </p>
                </div>
              </div>
            )}

            {/* Quick-Load Studio Showcase & Cinema Posters Strip */}
            <div className="studio-card rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#FAFAFA]">
                  Showcase Frames &amp; Cinema Posters
                </p>
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  One-Tap Load
                </span>
              </div>
              <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
                {BUILTIN_SHOWCASE_SAMPLES.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => handleLoadImageUrl(sample.url, sample.title)}
                    title={`Load ${sample.title}`}
                    className={`group relative h-20 w-24 shrink-0 overflow-hidden rounded-lg border bg-[#09090B] transition-colors cursor-pointer ${
                      sourceUrl === sample.url
                        ? 'border-[#F5C563]'
                        : 'border-white/[0.1] hover:border-[#E6A93C]/70'
                    }`}
                  >
                    <img
                      src={sample.url}
                      alt={sample.title}
                      loading="lazy"
                      className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </button>
                ))}
                {catalogPosterCandidates.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleLoadImageUrl(item.posterUrl, item.title)}
                    title={`Enhance ${item.title} poster`}
                    className={`group relative h-20 w-14 shrink-0 overflow-hidden rounded-lg border bg-[#09090B] transition-colors cursor-pointer ${
                      sourceUrl === item.posterUrl
                        ? 'border-[#F5C563]'
                        : 'border-white/[0.1] hover:border-[#E6A93C]/70'
                    }`}
                  >
                    <img
                      src={item.thumbUrl}
                      alt={item.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Right 4 Columns: Precision Mastering Inspector */}
          <div className="lg:col-span-4 studio-card rounded-2xl p-5 space-y-5">
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-3.5">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#F5C563]" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-[#FAFAFA]">
                  Mastering Console
                </h2>
              </div>

              <button
                type="button"
                onClick={handleResetSettings}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#08080D] px-2.5 py-1.5 text-[11px] font-medium text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-white/25 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            </div>

            {/* Live Dual Histogram Scope */}
            <HistogramScope
              before={result?.beforeHistogram}
              after={result?.afterHistogram}
            />

            {/* Pro Mastering Presets */}
            <div className="space-y-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                Mastering Profiles
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                {ENHANCER_PRESETS.map((preset) => {
                  const active = settings.preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={`w-full text-left rounded-xl border px-3 py-2.5 transition-colors cursor-pointer ${
                        active
                          ? 'border-[#F5C563] bg-[#E6A93C]/14'
                          : 'border-white/[0.08] bg-[#08080D] hover:border-white/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs font-semibold ${
                            active ? 'text-[#F5C563]' : 'text-[#FAFAFA]'
                          }`}
                        >
                          {preset.label}
                        </span>
                        <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                          {active ? 'Active' : preset.tag}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#71717A] mt-0.5 leading-snug">
                        {preset.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Super-Resolution Multiplier */}
            <div className="space-y-2 border-t border-white/[0.08] pt-4">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                  Super-Resolution Scale
                </p>
                {result && (
                  <span className="font-mono text-[10px] tabular-nums text-[#F5C563]">
                    {result.width}×{result.height}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {([1, 2, 3, 4] as const).map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, scale }))}
                    className={`min-h-[40px] rounded-xl border text-xs font-mono font-bold transition-colors cursor-pointer ${
                      settings.scale === scale
                        ? 'border-[#F5C563] bg-[#E6A93C] text-[#050507]'
                        : 'border-white/[0.08] bg-[#08080D] text-[#D4D4D8] hover:border-white/25'
                    }`}
                  >
                    {scale === 1 ? '1×' : scale === 2 ? '2× HD' : scale === 3 ? '3× QHD' : '4× 4K'}
                  </button>
                ))}
              </div>
            </div>

            {/* Precision Optical, Tone & Color Sliders */}
            <div className="space-y-3.5 border-t border-white/[0.08] pt-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                Optics &amp; Tone Pipeline
              </p>
              {[
                { key: 'sharpness', label: 'Edge Reconstruction', min: 0, max: 100 },
                { key: 'denoise', label: 'Bilateral De-Noise', min: 0, max: 100 },
                { key: 'clarity', label: 'Micro-Contrast Clarity', min: 0, max: 100 },
                { key: 'autoLevels', label: 'HDR Dynamic Contrast', min: 0, max: 100 },
                { key: 'shadows', label: 'Shadow Recovery', min: 0, max: 100 },
                { key: 'highlights', label: 'Highlight Roll-Off', min: 0, max: 100 },
                { key: 'vibrance', label: 'Skin-Safe Vibrance', min: -20, max: 60 },
                { key: 'warmth', label: 'Color Temperature', min: -30, max: 30 },
              ].map((slider) => {
                const value = settings[slider.key as keyof EnhancerSettings] as number;
                const signed = slider.key === 'vibrance' || slider.key === 'warmth';
                return (
                  <div key={slider.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#D4D4D8] font-medium">{slider.label}</span>
                      <span className="font-mono text-[11px] tabular-nums text-[#F5C563]">
                        {signed && value > 0 ? `+${value}` : value}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={slider.min}
                      max={slider.max}
                      value={value}
                      onChange={(e) => {
                        const nextVal = Number(e.target.value);
                        setSettings((prev) => ({
                          ...prev,
                          [slider.key]: nextVal,
                        }));
                      }}
                      className="w-full accent-[#E6A93C] cursor-pointer"
                    />
                  </div>
                );
              })}

              {/* Auto White Balance Toggle */}
              <button
                type="button"
                onClick={() => setSettings((prev) => ({ ...prev, autoBalance: !prev.autoBalance }))}
                className="flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-[#08080D] px-3 py-2.5 text-left hover:border-white/20 transition-colors cursor-pointer"
              >
                <div>
                  <span className="block text-xs font-semibold text-[#FAFAFA]">
                    Auto White Balance
                  </span>
                  <span className="block text-[10px] text-[#71717A]">
                    Neutralizes indoor yellow/blue color casts
                  </span>
                </div>
                <span
                  className={`font-mono text-[10px] font-bold uppercase tracking-wider ${
                    settings.autoBalance ? 'text-[#F5C563]' : 'text-[#71717A]'
                  }`}
                >
                  {settings.autoBalance ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            {/* Output Format & Export */}
            <div className="space-y-2.5 border-t border-white/[0.08] pt-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#A1A1AA]">
                Master Export Format
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'image/png', label: 'PNG Lossless' },
                    { id: 'image/webp', label: 'WebP Ultra' },
                    { id: 'image/jpeg', label: 'JPEG 100%' },
                  ] as Array<{ id: EnhancerOutputFormat; label: string }>
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, outputFormat: fmt.id }))}
                    className={`min-h-[38px] rounded-xl border px-2 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      settings.outputFormat === fmt.id
                        ? 'border-[#F5C563] bg-[#E6A93C]/20 text-[#F5C563]'
                        : 'border-white/[0.08] bg-[#08080D] text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Export Action Buttons */}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!result || isEnhancing}
                onClick={handleDownloadEnhanced}
                className="min-h-[48px] w-full studio-btn-gold inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold disabled:opacity-45 cursor-pointer"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>
                  {isEnhancing
                    ? `Mastering (${progress.percent}%)...`
                    : result
                      ? `Download ${getExtensionForFormat(result.mimeType).toUpperCase()} (${result.width}×${result.height})`
                      : 'Upload or Pick Frame to Enhance'}
                </span>
              </button>

              {result && (
                <button
                  type="button"
                  disabled={isEnhancing}
                  onClick={() => void handleCopyEnhancedToClipboard()}
                  className="min-h-[40px] w-full inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#08080D] px-4 py-2 text-xs font-semibold text-[#D4D4D8] hover:border-[#E6A93C]/60 hover:text-white disabled:opacity-45 transition-colors cursor-pointer"
                >
                  {copiedNotice ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      <span className="text-emerald-300">Copied Master to Clipboard</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[#F5C563]" aria-hidden="true" />
                      <span>Copy Enhanced Image</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
