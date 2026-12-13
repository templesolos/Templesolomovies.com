import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';

interface ImageCropModalProps {
  isOpen: boolean;
  file: File | null;
  kind: 'avatar' | 'cover';
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
}

export function ImageCropModal({
  isOpen,
  file,
  kind,
  onCancel,
  onConfirm,
}: ImageCropModalProps) {
  const [imageUrl, setImageUrl] = useState<string>('');
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [saving, setSaving] = useState(false);

  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const isAvatar = kind === 'avatar';
  const frameW = isAvatar ? 280 : 360;
  const frameH = isAvatar ? 280 : 180;

  useEffect(() => {
    if (!isOpen || !file) {
      setImageUrl('');
      setNaturalSize(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isOpen, file]);

  if (!isOpen || !file || !imageUrl) return null;

  const baseScale = naturalSize
    ? Math.max(frameW / naturalSize.w, frameH / naturalSize.h)
    : 1;
  const effectiveScale = baseScale * zoom;

  const clampOffset = (nx: number, ny: number, nextZoom = zoom) => {
    if (!naturalSize) return { x: 0, y: 0 };
    const scale = Math.max(frameW / naturalSize.w, frameH / naturalSize.h) * nextZoom;
    const dispW = naturalSize.w * scale;
    const dispH = naturalSize.h * scale;
    const maxX = Math.max(0, (dispW - frameW) / 2);
    const maxY = Math.max(0, (dispH - frameH) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, nx)),
      y: Math.max(-maxY, Math.min(maxY, ny)),
    };
  };

  const handleConfirm = async () => {
    const imgEl = imgRef.current;
    if (!imgEl || !naturalSize || saving) return;
    setSaving(true);
    try {
      const outW = isAvatar ? 720 : 1200;
      const outH = isAvatar ? 720 : 600;
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize image cropper.');

      const ratio = outW / frameW;
      const dispW = naturalSize.w * effectiveScale * ratio;
      const dispH = naturalSize.h * effectiveScale * ratio;
      const drawX = (outW - dispW) / 2 + offset.x * ratio;
      const drawY = (outH - dispH) / 2 + offset.y * ratio;

      ctx.fillStyle = '#111114';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(imgEl, drawX, drawY, dispW, dispH);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error('Could not encode cropped image.'));
          },
          'image/jpeg',
          0.9
        );
      });

      const croppedFile = new File(
        [blob],
        `${kind}_${Date.now()}.jpg`,
        { type: 'image/jpeg' }
      );
      await onConfirm(croppedFile);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAvatar ? 'Crop profile photo' : 'Crop cover photo'}
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/85 p-3 sm:p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/[0.1] bg-[#0B0B10] text-[#FAFAFA] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08]">
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            aria-label="Cancel crop"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full hover:bg-white/10 text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <h2 className="font-display text-base font-extrabold text-[#FAFAFA]">
            {isAvatar ? 'Preview & crop profile photo' : 'Preview & crop cover photo'}
          </h2>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setOffset({ x: 0, y: 0 });
            }}
            aria-label="Reset crop"
            title="Reset position & zoom"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full hover:bg-white/10 text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
          >
            <RotateCcw className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="p-4 bg-[#18181B] flex flex-col items-center gap-3">
          <p className="text-[11px] font-medium text-white/75">
            Drag image to reposition · Use slider to zoom
          </p>
          <div
            style={{ width: frameW, height: frameH }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              dragRef.current = {
                startX: e.clientX,
                startY: e.clientY,
                origX: offset.x,
                origY: offset.y,
              };
            }}
            onPointerMove={(e) => {
              if (!dragRef.current) return;
              const dx = e.clientX - dragRef.current.startX;
              const dy = e.clientY - dragRef.current.startY;
              setOffset(clampOffset(dragRef.current.origX + dx, dragRef.current.origY + dy));
            }}
            onPointerUp={() => {
              dragRef.current = null;
            }}
            onPointerCancel={() => {
              dragRef.current = null;
            }}
            className={`relative overflow-hidden bg-black touch-none select-none cursor-grab active:cursor-grabbing border-2 border-white/80 shadow-xl ${
              isAvatar ? 'rounded-full' : 'rounded-2xl'
            }`}
          >
            <img
              ref={imgRef}
              src={imageUrl}
              alt="Crop preview"
              draggable={false}
              onLoad={(e) => {
                const target = e.currentTarget;
                setNaturalSize({ w: target.naturalWidth || 800, h: target.naturalHeight || 800 });
              }}
              style={{
                width: naturalSize ? `${naturalSize.w * effectiveScale}px` : '100%',
                height: naturalSize ? `${naturalSize.h * effectiveScale}px` : '100%',
                maxWidth: 'none',
                position: 'absolute',
                left: '50%',
                top: '50%',
                transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px))`,
              }}
            />
          </div>
        </div>

        <div className="p-4 space-y-4">
          <div className="flex items-center gap-3">
            <ZoomOut className="h-4 w-4 text-[#A1A1AA] shrink-0" />
            <input
              type="range"
              min={1}
              max={2.6}
              step={0.05}
              value={zoom}
              onChange={(e) => {
                const nextZoom = Number(e.target.value);
                setZoom(nextZoom);
                setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom));
              }}
              aria-label="Zoom image"
              className="flex-1 accent-[#E6A93C] cursor-pointer"
            />
            <ZoomIn className="h-4 w-4 text-[#A1A1AA] shrink-0" />
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              disabled={saving}
              className="flex-1 min-h-[44px] rounded-xl border border-white/[0.1] bg-[#16161F] text-sm font-bold text-[#FAFAFA] hover:bg-[#1E1E2A] active:scale-[0.98] transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={saving || !naturalSize}
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#E6A93C] to-[#F5C563] text-sm font-bold text-[#050507] hover:brightness-105 active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              <span>{saving ? 'Saving...' : 'Save photo'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
