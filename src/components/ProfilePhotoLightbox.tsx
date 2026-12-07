import { useEffect, useState } from 'react';
import { X, ZoomIn, ZoomOut } from 'lucide-react';

interface ProfilePhotoLightboxProps {
  isOpen: boolean;
  onClose: () => void;
  imageUrl?: string;
  name: string;
  username?: string;
  label?: string;
}

export function ProfilePhotoLightbox({
  isOpen,
  onClose,
  imageUrl,
  name,
  username,
  label = 'Profile photo',
}: ProfilePhotoLightboxProps) {
  const [zoomed, setZoomed] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setZoomed(false);
    setImgFailed(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, imageUrl, onClose]);

  if (!isOpen) return null;

  const cleanUrl = imageUrl?.trim() || '';
  const hasImage = cleanUrl.length > 0 && !imgFailed;
  const initials =
    (name || 'M')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'M';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${name} ${label}`}
      onClick={onClose}
      className="fixed inset-0 z-[90] flex flex-col bg-[#050507]/95 backdrop-blur-md p-4 sm:p-6"
    >
      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 pb-3"
      >
        <div className="min-w-0">
          <p className="font-display text-sm sm:text-base font-bold text-[#FAFAFA] truncate">
            {name}
          </p>
          {username && (
            <p className="font-mono text-xs text-[#E6A93C] truncate">
              @{username} · {label}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {hasImage && (
            <button
              type="button"
              onClick={() => setZoomed((z) => !z)}
              aria-label={zoomed ? 'Reset zoom' : 'Zoom in'}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/15 bg-[#121216] text-[#FAFAFA] hover:border-[#E6A93C]/70 hover:text-[#F5C563] cursor-pointer transition-colors"
            >
              {zoomed ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo viewer"
            className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-white/15 bg-[#121216] text-[#FAFAFA] hover:border-[#E6A93C]/70 hover:text-[#F5C563] cursor-pointer transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Main Photo Stage */}
      <div className="flex flex-1 items-center justify-center overflow-auto">
        <div
          onClick={(e) => e.stopPropagation()}
          className="relative flex max-h-[82vh] max-w-full items-center justify-center"
        >
          {hasImage ? (
            <img
              src={cleanUrl}
              alt={`${name} ${label}`}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              onClick={() => setZoomed((z) => !z)}
              className={`max-h-[78vh] max-w-[92vw] sm:max-w-[680px] rounded-2xl border border-white/10 object-contain shadow-2xl transition-transform duration-200 cursor-zoom-in ${
                zoomed ? 'scale-150 cursor-zoom-out' : 'scale-100'
              }`}
            />
          ) : (
            <div className="flex flex-col items-center gap-4 rounded-2xl border border-white/10 bg-[#121216] px-10 py-10 text-center">
              <div className="flex h-36 w-36 items-center justify-center rounded-full border border-[#E6A93C]/60 bg-[#E6A93C]/15 font-display text-5xl font-bold text-[#F5C563]">
                {initials}
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#FAFAFA]">{name}</p>
                <p className="text-xs text-[#A1A1AA]">No profile picture uploaded yet</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
