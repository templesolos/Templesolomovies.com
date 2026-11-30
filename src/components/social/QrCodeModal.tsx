import { useEffect, useState } from 'react';
import { Check, Copy, Download, Share2, X } from 'lucide-react';
import QRCode from 'qrcode';

interface QrCodeModalProps {
  isOpen: boolean;
  onClose: () => void;
  username: string;
  displayName: string;
}

export function QrCodeModal({ isOpen, onClose, username, displayName }: QrCodeModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const cleanHandle = username.replace(/^@+/, '').toLowerCase();
  const profileUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/@${cleanHandle}`
      : `https://templesolosmovies.com/@${cleanHandle}`;

  useEffect(() => {
    if (!isOpen || !cleanHandle) return;
    let active = true;
    void QRCode.toDataURL(profileUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#09090B', light: '#FAFAFA' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [isOpen, cleanHandle, profileUrl]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(profileUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleShare = async () => {
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: `${displayName} (@${cleanHandle}) on Temple Cinema`,
          text: `Check out @${cleanHandle} on Temple Cinema`,
          url: profileUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopy();
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `temple-cinema-${cleanHandle}-qr.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Share profile QR code"
    >
      <div className="w-full max-w-sm rounded-2xl border border-[#27272A] bg-[#111114] p-5 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-[#FAFAFA]">{displayName}</h3>
            <p className="text-xs text-[#E5A93B]">@{cleanHandle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR modal"
            className="flex h-12 w-12 items-center justify-center rounded-xl text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center justify-center rounded-xl bg-[#FAFAFA] p-4">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR code for @${cleanHandle}`}
              className="h-56 w-56 object-contain"
            />
          ) : (
            <div className="h-56 w-56 flex items-center justify-center text-xs text-zinc-500">
              Generating QR...
            </div>
          )}
        </div>

        <p className="truncate rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#A1A1AA] text-center">
          {profileUrl}
        </p>

        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-3 text-xs font-medium text-[#FAFAFA] hover:bg-[#27272A] cursor-pointer"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleShare()}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#E5A93B] px-3 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
          >
            <Share2 className="h-4 w-4" />
            <span>Share</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadQr}
            disabled={!qrDataUrl}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-[#27272A] bg-[#18181B] px-3 text-xs font-medium text-[#FAFAFA] hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            <span>Save</span>
          </button>
        </div>
      </div>
    </div>
  );
}
