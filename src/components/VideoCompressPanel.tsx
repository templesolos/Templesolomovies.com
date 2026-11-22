import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, RotateCcw, Scissors, Sparkles, X } from 'lucide-react';
import type { MovieQuality } from '../types/cinema';
import { formatFileSize } from '../utils/format';
import {
  compressVideoInBrowser,
  estimateCompressedSizeBytes,
  isBrowserVideoCompressionSupported,
  type VideoCompressionPreset,
} from '../utils/videoCompressor';

interface VideoCompressPanelProps {
  videoFile: File;
  durationSec: number;
  disabled?: boolean;
  isUploading?: boolean;
  onPauseOrAbortForCompress?: () => void;
  onCompressedFile: (compressedFile: File, recommendedQuality: MovieQuality, autoUpload?: boolean) => void;
  onRestoreOriginal?: (originalFile: File) => void;
}

const PRESET_OPTIONS: Array<{
  id: VideoCompressionPreset;
  label: string;
  qualityMap: MovieQuality;
}> = [
  { id: 'fit-100mb', label: 'Fit < 95 MB', qualityMap: '480p HD' },
  { id: '360p', label: '360p Fastest', qualityMap: '360p HD' },
  { id: '480p', label: '480p Balanced', qualityMap: '480p HD' },
  { id: '720p', label: '720p HD', qualityMap: '720p HD' },
];

export const VideoCompressPanel = memo(function VideoCompressPanel({
  videoFile,
  durationSec,
  disabled = false,
  isUploading = false,
  onPauseOrAbortForCompress,
  onCompressedFile,
  onRestoreOriginal,
}: VideoCompressPanelProps) {
  const [preset, setPreset] = useState<VideoCompressionPreset>(() =>
    videoFile.size > 95 * 1024 * 1024 ? 'fit-100mb' : '360p'
  );
  const [isCompressing, setIsCompressing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [writtenBytes, setWrittenBytes] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [compressedStats, setCompressedStats] = useState<{
    originalFile: File;
    originalSize: number;
    newSize: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const supported = isBrowserVideoCompressionSupported();

  // Reset compressed banner only when user picks a brand new original file outside this panel
  useEffect(() => {
    setErrorText(null);
    setProgressPct(0);
    setWrittenBytes(0);
  }, [videoFile.name, videoFile.size]);

  const estimatedBytes = useMemo(
    () => estimateCompressedSizeBytes(durationSec, preset, videoFile.size),
    [durationSec, preset, videoFile.size]
  );

  if (!supported) {
    return (
      <div className="rounded-xl border border-[#27272A] bg-[#111114] px-3.5 py-2.5 text-[11px] text-[#A1A1AA]">
        In-browser video compression is unavailable in this browser — Temple Vault Server will still upload your video using adaptive low-data chunks.
      </div>
    );
  }

  const isLongClip = durationSec > 300;
  const needsSizeReduction = videoFile.size > 100 * 1024 * 1024;

  const handleCompress = async (restartAfterCompress = false) => {
    if (isCompressing || (disabled && !isUploading)) return;
    if (isUploading) {
      onPauseOrAbortForCompress?.();
    }
    setErrorText(null);
    setIsCompressing(true);
    setProgressPct(0);
    setWrittenBytes(0);
    setStatusText('Preparing compressor...');

    const controller = new AbortController();
    abortRef.current = controller;
    const originalBeforeRun = compressedStats?.originalFile || videoFile;

    try {
      const result = await compressVideoInBrowser({
        file: originalBeforeRun,
        preset,
        signal: controller.signal,
        onProgress: (pct, bytes) => {
          setProgressPct(pct);
          setWrittenBytes(bytes);
        },
        onStatus: setStatusText,
      });

      const chosen = PRESET_OPTIONS.find((p) => p.id === preset);
      const recommendedQuality: MovieQuality =
        result.height <= 360 ? '360p HD' : result.height <= 480 ? '480p HD' : chosen?.qualityMap || '720p HD';

      setCompressedStats({
        originalFile: originalBeforeRun,
        originalSize: originalBeforeRun.size,
        newSize: result.compressedSizeBytes,
      });
      onCompressedFile(result.file, recommendedQuality, restartAfterCompress);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Could not compress movie.');
    } finally {
      abortRef.current = null;
      setIsCompressing(false);
      setStatusText('');
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleRestore = () => {
    if (!compressedStats || isCompressing || disabled || isUploading) return;
    const orig = compressedStats.originalFile;
    setCompressedStats(null);
    setErrorText(null);
    onRestoreOriginal?.(orig);
  };

  const savedPercent =
    compressedStats && compressedStats.originalSize > 0
      ? Math.max(
          0,
          Math.round(
            ((compressedStats.originalSize - compressedStats.newSize) /
              compressedStats.originalSize) *
              100
          )
        )
      : 0;

  return (
    <div className="rounded-xl border border-[#E6A93C]/30 bg-[#111114] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Scissors className="h-4 w-4 text-[#E6A93C] shrink-0" aria-hidden="true" />
          <span className="text-xs font-semibold text-[#FAFAFA]">
            Compress Movie for Faster Upload
          </span>
        </div>
        {needsSizeReduction && !compressedStats && (
          <span className="font-mono text-[10px] font-semibold text-[#E6A93C]">
            Saves data &amp; uploads much faster
          </span>
        )}
      </div>

      {compressedStats ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0 text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span>
              Compressed{' '}
              <strong>{formatFileSize(compressedStats.originalSize)}</strong> →{' '}
              <strong>{formatFileSize(compressedStats.newSize)}</strong>
              {savedPercent > 0 ? ` (${savedPercent}% smaller & faster)` : ''}
            </span>
          </div>
          {onRestoreOriginal && (
            <button
              type="button"
              disabled={disabled || isUploading}
              onClick={handleRestore}
              className="inline-flex items-center gap-1 rounded-md border border-[#27272A] bg-[#09090B] px-2.5 py-1 text-[11px] font-medium text-[#D4D4D8] hover:text-[#FAFAFA] disabled:opacity-45 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Use Original</span>
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {PRESET_OPTIONS.map((opt) => {
              const active = preset === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isCompressing || (disabled && !isUploading)}
                  onClick={() => setPreset(opt.id)}
                  className={`min-h-[36px] rounded-lg border px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                    active
                      ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#E6A93C] font-semibold'
                      : 'border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <p className="text-[11px] font-mono text-[#A1A1AA]">
              {estimatedBytes !== null
                ? `Est. output: ~${formatFileSize(estimatedBytes)} (from ${formatFileSize(videoFile.size)})`
                : `Current size: ${formatFileSize(videoFile.size)}`}
            </p>

            {isCompressing ? (
              <button
                type="button"
                onClick={handleCancel}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-500/20 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={disabled && !isUploading}
                onClick={() => void handleCompress(isUploading)}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#E6A93C] px-3.5 py-1.5 text-xs font-bold text-[#0A0A0C] hover:bg-[#F5C563] disabled:opacity-45 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isUploading ? 'Compress & Re-upload Faster' : 'Compress Movie Now'}</span>
              </button>
            )}
          </div>

          {isLongClip && !isCompressing && (
            <p className="text-[11px] text-[#71717A]">
              Note: Browser compression runs in real time (~{Math.ceil(durationSec / 60)} min). For full-length movies, Temple Vault Server uploads directly in adaptive chunks.
            </p>
          )}
        </>
      )}

      {isCompressing && (
        <div className="space-y-1 pt-1">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#E6A93C]">
            <span>{statusText || 'Compressing...'}</span>
            <span>
              {writtenBytes > 0 ? `${formatFileSize(writtenBytes)} · ` : ''}
              {progressPct}%
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#27272A]">
            <div
              className="h-full bg-[#E6A93C] transition-all duration-150"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      {errorText && (
        <p className="text-[11px] text-red-300">{errorText}</p>
      )}
    </div>
  );
});
