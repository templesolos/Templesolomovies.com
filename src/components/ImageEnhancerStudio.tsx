import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Columns2,
  Download,
  ImagePlus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getOptimizedPosterUrl } from '../services/cloudinary';
import type { Movie } from '../types/cinema';
import {
  DEFAULT_ENHANCER_SETTINGS,
  ENHANCER_PRESETS,
  enhanceImageWithDsp,
  formatBytesCompact,
  getExtensionForFormat,
  type EnhancedImageResult,
  type EnhancerOutputFormat,
  type EnhancerPresetId,
  type EnhancerSettings,
} from '../utils/imageEnhancer';

interface ImageEnhancerStudioProps {
  movies?: Movie[];
  onBackToCinema?: () => void;
}

type CompareMode = 'split' | 'side-by-side' | 'enhanced';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export function ImageEnhancerStudio({
  movies = [],
  onBackToCinema,
}: ImageEnhancerStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const splitStageRef = useRef<HTMLDivElement | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const objectUrlsToRevokeRef = useRef<string[]>([]);

  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState<string>('temple-enhanced');
  const [sourceBytes, setSourceBytes] = useState<number>(0);
  const [settings, setSettings] = useState<EnhancerSettings>(DEFAULT_ENHANCER_SETTINGS);
  const [result, setResult] = useState<EnhancedImageResult | null>(null);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const [compareMode, setCompareMode] = useState<CompareMode>('split');
  const [splitPct, setSplitPct] = useState<number>(52);
  const [isDraggingSplit, setIsDraggingSplit] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [downloadedNotice, setDownloadedNotice] = useState(false);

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
    const list: Array<{ id: string; title: string; posterUrl: string }> = [];
    for (const m of movies) {
      if (!m.posterUrl || m.posterUrl.startsWith('data:')) continue;
      if (seen.has(m.posterUrl)) continue;
      seen.add(m.posterUrl);
      list.push({ id: m.id, title: m.title, posterUrl: m.posterUrl });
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
      try {
        const enhanced = await enhanceImageWithDsp(targetSource, nextSettings, controller.signal);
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

  // Auto-re-enhance shortly after settings adjust while an image is loaded
  useEffect(() => {
    if (!sourceUrl) return;
    const timer = window.setTimeout(() => {
      void runEnhancement(sourceUrl, settings);
    }, 180);
    return () => window.clearTimeout(timer);
  }, [sourceUrl, settings, runEnhancement]);

  const handleFilePicked = useCallback(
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
      const base = file.name.replace(/\.[^/.]+$/, '').replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '');
      setSourceName(base || 'temple-image');
      setSourceBytes(file.size);
      setResult(null);
      setZoomed(false);
      setSourceUrl(blobUrl);
    },
    [registerTempUrl]
  );

  const handleLoadCatalogPoster = useCallback((posterUrl: string, title: string) => {
    const cleanName = title.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    setSourceName(cleanName || 'cinema-poster');
    setSourceBytes(0);
    setResult(null);
    setZoomed(false);
    setErrorMsg(null);
    setSourceUrl(getOptimizedPosterUrl(posterUrl, 960));
  }, []);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) handleFilePicked(dropped);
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

  const updateSplitFromPointer = (clientX: number) => {
    const stage = splitStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(4, Math.min(96, pct)));
  };

  const handleResetSettings = () => {
    setSettings(DEFAULT_ENHANCER_SETTINGS);
  };

  const activePresetMeta =
    ENHANCER_PRESETS.find((p) => p.id === settings.preset) || ENHANCER_PRESETS[0];

  return (
    <section
      id="image-enhancer"
      aria-labelledby="image-enhancer-heading"
      className="min-h-[82vh] w-full max-w-full bg-[#09090B]"
    >
      {/* Top Studio Header */}
      <div className="border-b border-[#27272A] bg-[#0A0A0C]">
        <div className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-medium text-[#E5A93B] mb-1">
                <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Ultra HD Restoration &amp; Upscale Lab</span>
              </div>
              <h1
                id="image-enhancer-heading"
                className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]"
              >
                Image Enhancer Studio
              </h1>
              <p className="text-xs sm:text-sm text-[#A1A1AA] mt-0.5">
                Upload any photo or poster to upscale up to 4K, strip grain, boost edge clarity, compare before/after, and download full quality.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-semibold text-[#FAFAFA] hover:border-[#E5A93B] cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                <span>{sourceUrl ? 'Replace Image' : 'Upload Image'}</span>
              </button>

              {onBackToCinema && (
                <button
                  type="button"
                  onClick={onBackToCinema}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-[#E5A93B] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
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
          handleFilePicked(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Main Studio Workspace */}
      <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 Columns: Unobstructed Preview & Comparison Stage */}
          <div className="lg:col-span-8 space-y-4">
            {/* Stage Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#27272A] bg-[#111114] px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCompareMode('split')}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    compareMode === 'split'
                      ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                      : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                  }`}
                >
                  <SplitSquareHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Split Compare</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('side-by-side')}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    compareMode === 'side-by-side'
                      ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                      : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                  }`}
                >
                  <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Side by Side</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('enhanced')}
                  className={`min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    compareMode === 'enhanced'
                      ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                      : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Enhanced Only</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {result && (
                  <button
                    type="button"
                    onClick={() => setZoomed((z) => !z)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-1.5 text-xs font-medium text-[#D4D4D8] hover:border-[#E5A93B] cursor-pointer"
                  >
                    {zoomed ? (
                      <>
                        <ZoomOut className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>Fit</span>
                      </>
                    ) : (
                      <>
                        <ZoomIn className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                        <span>Inspect 1:1</span>
                      </>
                    )}
                  </button>
                )}

                {result && (
                  <button
                    type="button"
                    disabled={isEnhancing}
                    onClick={handleDownloadEnhanced}
                    className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-4 py-1.5 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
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

            {/* Canvas / Dropzone Area */}
            {!sourceUrl ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                className={`flex min-h-[380px] sm:min-h-[460px] flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
                  isDraggingFile
                    ? 'border-[#E5A93B] bg-[#E5A93B]/10'
                    : 'border-[#27272A] bg-[#0C0C0E] hover:border-[#E5A93B]/70'
                }`}
              >
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-[#27272A] bg-[#111114] text-[#E5A93B] mb-4">
                  <ImagePlus className="h-8 w-8" aria-hidden="true" />
                </div>
                <h2 className="font-display text-xl font-bold text-[#FAFAFA]">
                  Drop any photo or click to upload
                </h2>
                <p className="mt-1.5 max-w-md text-xs sm:text-sm text-[#A1A1AA]">
                  Supports JPG, PNG, WEBP, AVIF, BMP up to 25 MB. Runs locally at full pixel fidelity — preserves natural faces, edges, and film posters with zero watermarks.
                </p>
                <span className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-2.5 text-xs font-bold text-[#09090B]">
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  <span>Choose Image File</span>
                </span>
              </div>
            ) : (
              <div className="relative rounded-2xl border border-[#27272A] bg-[#070709] overflow-hidden">
                {compareMode === 'side-by-side' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#27272A]">
                    <div className="relative flex flex-col items-center justify-center p-3 min-h-[320px] sm:min-h-[440px]">
                      <span className="self-start mb-2 rounded-md border border-[#27272A] bg-[#111114] px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#A1A1AA]">
                        Original
                      </span>
                      <img
                        src={sourceUrl}
                        alt="Original source"
                        referrerPolicy="no-referrer"
                        className={`max-h-[480px] w-full rounded-lg ${
                          zoomed ? 'object-none overflow-auto' : 'object-contain'
                        }`}
                      />
                    </div>
                    <div className="relative flex flex-col items-center justify-center p-3 min-h-[320px] sm:min-h-[440px]">
                      <span className="self-start mb-2 rounded-md border border-[#E5A93B]/50 bg-[#E5A93B]/15 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#E5A93B]">
                        Enhanced {settings.scale}×
                      </span>
                      {result ? (
                        <img
                          src={result.objectUrl}
                          alt="Enhanced high resolution output"
                          className={`max-h-[480px] w-full rounded-lg ${
                            zoomed ? 'object-none overflow-auto' : 'object-contain'
                          }`}
                        />
                      ) : (
                        <div className="flex h-64 items-center justify-center text-xs text-[#A1A1AA]">
                          Rendering high-quality enhancement...
                        </div>
                      )}
                    </div>
                  </div>
                ) : compareMode === 'enhanced' ? (
                  <div className="relative flex min-h-[360px] sm:min-h-[480px] items-center justify-center p-3 overflow-auto">
                    <img
                      src={result?.objectUrl || sourceUrl}
                      alt="Enhanced preview"
                      referrerPolicy="no-referrer"
                      className={
                        zoomed
                          ? 'max-w-none'
                          : 'max-h-[540px] w-full object-contain rounded-lg'
                      }
                    />
                  </div>
                ) : (
                  <div
                    ref={splitStageRef}
                    onPointerDown={(e) => {
                      setIsDraggingSplit(true);
                      e.currentTarget.setPointerCapture(e.pointerId);
                      updateSplitFromPointer(e.clientX);
                    }}
                    onPointerMove={(e) => {
                      if (isDraggingSplit) updateSplitFromPointer(e.clientX);
                    }}
                    onPointerUp={() => setIsDraggingSplit(false)}
                    onPointerCancel={() => setIsDraggingSplit(false)}
                    className="relative min-h-[360px] sm:min-h-[500px] w-full select-none overflow-hidden cursor-ew-resize flex items-center justify-center bg-[#050507]"
                    style={{ touchAction: 'none' }}
                  >
                    {/* Base: Enhanced */}
                    <img
                      src={result?.objectUrl || sourceUrl}
                      alt="Enhanced image"
                      referrerPolicy="no-referrer"
                      draggable={false}
                      className="max-h-[540px] w-full object-contain pointer-events-none"
                    />

                    {/* Overlay: Original clipped from left to splitPct */}
                    <div
                      className="absolute inset-0 flex items-center justify-center pointer-events-none"
                      style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
                    >
                      <img
                        src={sourceUrl}
                        alt="Original image"
                        referrerPolicy="no-referrer"
                        draggable={false}
                        className="max-h-[540px] w-full object-contain pointer-events-none"
                      />
                    </div>

                    {/* Split Labels */}
                    <span className="pointer-events-none absolute left-3 top-3 rounded-md border border-[#27272A] bg-[#09090B]/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#D4D4D8]">
                      Before
                    </span>
                    <span className="pointer-events-none absolute right-3 top-3 rounded-md border border-[#E5A93B]/60 bg-[#09090B]/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#E5A93B]">
                      After · {settings.scale}×
                    </span>

                    {/* Divider Handle */}
                    <div
                      className="pointer-events-none absolute inset-y-0 w-0.5 bg-[#E5A93B] shadow-[0_0_12px_rgba(229,169,59,0.75)]"
                      style={{ left: `${splitPct}%` }}
                    >
                      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full border-2 border-[#E5A93B] bg-[#09090B] text-[#E5A93B] shadow-xl">
                        <SplitSquareHorizontal className="h-4 w-4" aria-hidden="true" />
                      </div>
                    </div>
                  </div>
                )}

                {isEnhancing && (
                  <div className="absolute inset-x-0 bottom-3 flex justify-center pointer-events-none">
                    <span className="inline-flex items-center gap-2 rounded-xl border border-[#E5A93B]/60 bg-[#09090B]/92 px-3.5 py-1.5 font-mono text-xs text-[#E5A93B] shadow-xl">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Enhancing pixels at {settings.scale}× resolution...</span>
                    </span>
                  </div>
                )}
              </div>
            )}

            {errorMsg && (
              <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-300">
                {errorMsg}
              </p>
            )}

            {/* Resolution & Size Comparison Metrics */}
            {result && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Original Size
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#FAFAFA] mt-0.5">
                    {result.sourceWidth} × {result.sourceHeight}
                  </p>
                  {sourceBytes > 0 && (
                    <p className="font-mono text-[11px] tabular-nums text-[#71717A]">
                      {formatBytesCompact(sourceBytes)}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-[#E5A93B]/40 bg-[#14120D] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#E5A93B]">
                    Enhanced Output
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-[#E5A93B] mt-0.5">
                    {result.width} × {result.height}
                  </p>
                  <p className="font-mono text-[11px] tabular-nums text-[#D4D4D8]">
                    {formatBytesCompact(result.bytes)}
                  </p>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Preset
                  </p>
                  <p className="text-xs font-semibold text-[#FAFAFA] mt-1 truncate">
                    {activePresetMeta.label}
                  </p>
                </div>

                <div className="rounded-xl border border-[#27272A] bg-[#111114] p-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Render Time
                  </p>
                  <p className="font-mono text-sm font-bold tabular-nums text-emerald-400 mt-0.5">
                    {result.elapsedMs} ms
                  </p>
                </div>
              </div>
            )}

            {/* Quick-Load Cinema Posters Strip */}
            {catalogPosterCandidates.length > 0 && (
              <div className="rounded-xl border border-[#27272A] bg-[#111114] p-4 space-y-2.5">
                <p className="text-xs font-semibold text-[#FAFAFA]">
                  Or pick a Temple Cinema poster to upscale &amp; download
                </p>
                <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-1">
                  {catalogPosterCandidates.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleLoadCatalogPoster(item.posterUrl, item.title)}
                      title={`Enhance ${item.title} poster`}
                      className="group relative h-20 w-14 shrink-0 overflow-hidden rounded-lg border border-[#27272A] bg-[#09090B] hover:border-[#E5A93B] transition-colors cursor-pointer"
                    >
                      <img
                        src={getOptimizedPosterUrl(item.posterUrl, 160)}
                        alt={item.title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right 4 Columns: DSP Restoration Controls */}
          <div className="lg:col-span-4 rounded-2xl border border-[#27272A] bg-[#111114] p-5 space-y-5">
            <div className="flex items-center justify-between gap-2 border-b border-[#27272A] pb-3.5">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#E5A93B]" aria-hidden="true" />
                <h2 className="font-display text-base font-bold text-[#FAFAFA]">
                  Enhancement Controls
                </h2>
              </div>

              <button
                type="button"
                onClick={handleResetSettings}
                className="inline-flex items-center gap-1 rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-[11px] font-medium text-[#A1A1AA] hover:text-[#FAFAFA] hover:border-[#3F3F46] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            </div>

            {/* Interactive Preset Buttons */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#D4D4D8]">Restoration Mode</p>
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
                          ? 'border-[#E5A93B] bg-[#E5A93B]/15'
                          : 'border-[#27272A] bg-[#09090B] hover:border-[#3F3F46]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-xs font-semibold ${
                            active ? 'text-[#E5A93B]' : 'text-[#FAFAFA]'
                          }`}
                        >
                          {preset.label}
                        </span>
                        {active && <Check className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />}
                      </div>
                      <p className="text-[11px] text-[#71717A] mt-0.5">{preset.description}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Resolution Scale Selector */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#D4D4D8]">Upscale Resolution</p>
              <div className="grid grid-cols-3 gap-2">
                {([1, 2, 4] as const).map((scale) => (
                  <button
                    key={scale}
                    type="button"
                    onClick={() => setSettings((s) => ({ ...s, scale }))}
                    className={`min-h-[42px] rounded-xl border text-xs font-mono font-bold transition-colors cursor-pointer ${
                      settings.scale === scale
                        ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                        : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                    }`}
                  >
                    {scale === 1 ? '1× Native' : scale === 2 ? '2× HD' : '4× Ultra'}
                  </button>
                ))}
              </div>
            </div>

            {/* Fine-Tuning Sliders */}
            <div className="space-y-3.5 border-t border-[#27272A] pt-4">
              {[
                { key: 'sharpness', label: 'Sharpness & Detail', min: 0, max: 100 },
                { key: 'denoise', label: 'Noise Reduction', min: 0, max: 100 },
                { key: 'clarity', label: 'Edge Clarity', min: 0, max: 100 },
                { key: 'autoLevels', label: 'Dynamic Contrast', min: 0, max: 100 },
                { key: 'vibrance', label: 'Color Vibrance', min: -20, max: 60 },
              ].map((slider) => {
                const value = settings[slider.key as keyof EnhancerSettings] as number;
                return (
                  <div key={slider.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#D4D4D8] font-medium">{slider.label}</span>
                      <span className="font-mono text-[11px] tabular-nums text-[#E5A93B]">
                        {value > 0 && slider.key === 'vibrance' ? `+${value}` : value}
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
                      className="w-full accent-[#E5A93B] cursor-pointer"
                    />
                  </div>
                );
              })}
            </div>

            {/* Output Format */}
            <div className="space-y-2 border-t border-[#27272A] pt-4">
              <p className="text-xs font-semibold text-[#D4D4D8]">Download Format</p>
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
                    className={`min-h-[40px] rounded-xl border px-2 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      settings.outputFormat === fmt.id
                        ? 'border-[#E5A93B] bg-[#E5A93B]/20 text-[#E5A93B]'
                        : 'border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Primary Download CTA */}
            <button
              type="button"
              disabled={!result || isEnhancing}
              onClick={handleDownloadEnhanced}
              className="min-h-[48px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#E5A93B] px-5 py-3 text-sm font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-45 cursor-pointer transition-colors"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>
                {isEnhancing
                  ? 'Processing High-Res Image...'
                  : result
                    ? `Download Enhanced ${getExtensionForFormat(result.mimeType).toUpperCase()} (${result.width}×${result.height})`
                    : 'Upload an Image to Enhance'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
