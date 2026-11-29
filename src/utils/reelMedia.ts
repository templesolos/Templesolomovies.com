import type { ReelPost } from '../types/cinema';

export type ReelVideoQuality = 'auto' | '360p' | '720p';

const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|avi|mkv|3gp|ts|flv|wmv)(\?.*)?$/i;
const CAMERA_FILENAME_PREFIX_REGEX =
  /^(vid|img|mvi|mov|dsc|dcim|screen[_\s-]?recording|whatsapp[_\s-]?(video|image)|inshot|capcut|trimmed|clip|output)[_\s-]?\d+/i;
const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

function hasFilenameHashToken(text: string): boolean {
  const tokens = text.trim().split(/[\s_.-]+/).filter(Boolean);
  return tokens.some((tok) => {
    if (tok.length < 8 || !/^[0-9a-f]+$/i.test(tok)) return false;
    const hasDigit = /\d/.test(tok);
    const hasHexLetter = /[a-f]/i.test(tok);
    return (hasDigit && hasHexLetter) || /^\d{8,}$/.test(tok);
  });
}

export function isRawFilenameCaption(raw?: string | null): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return true;
  if (VIDEO_EXT_REGEX.test(trimmed)) return true;
  if (UUID_REGEX.test(trimmed)) return true;
  if (CAMERA_FILENAME_PREFIX_REGEX.test(trimmed)) return true;
  if (hasFilenameHashToken(trimmed)) return true;
  if (/^[\d_\s.-]+$/.test(trimmed)) return true;
  return false;
}

export function cleanReelCaption(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed || isRawFilenameCaption(trimmed)) {
    return '';
  }
  return trimmed;
}

export function formatFilenameAsTitle(filename: string): string {
  const withoutExt = filename.replace(/\.[^/.]+$/, '').trim();
  if (!withoutExt) return '';
  const withoutTrailingHash = withoutExt
    .replace(/([_\s-]+)[0-9a-f]{8,}$/i, (full, _sep) => {
      const candidate = full.replace(/^[_\s-]+/, '');
      return /\d/.test(candidate) ? '' : full;
    })
    .replace(UUID_REGEX, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutTrailingHash || isRawFilenameCaption(withoutTrailingHash)) {
    return '';
  }
  return withoutTrailingHash.slice(0, 120);
}

export function deriveCloudinaryPosterUrl(videoUrl?: string | null): string | undefined {
  if (!videoUrl || typeof videoUrl !== 'string') return undefined;
  if (!videoUrl.includes('res.cloudinary.com') || !videoUrl.includes('/video/upload/')) {
    return undefined;
  }
  const [baseWithQuery] = videoUrl.split('#');
  const [cleanPath] = baseWithQuery.split('?');
  const jpgPath = cleanPath.replace(/\.(mp4|mov|webm|m4v|avi|mkv|3gp)(\?.*)?$/i, '.jpg');
  if (jpgPath === cleanPath && !jpgPath.endsWith('.jpg')) {
    return `${jpgPath.replace('/video/upload/', '/video/upload/so_0,w_640,c_limit,f_jpg,q_auto:good/')}.jpg`;
  }
  return jpgPath.replace('/video/upload/', '/video/upload/so_0,w_640,c_limit,f_jpg,q_auto:good/');
}

export function getReelPosterUrl(
  reel: Pick<ReelPost, 'thumbnailUrl' | 'moviePosterUrl' | 'videoUrl'>
): string | undefined {
  if (reel.thumbnailUrl && reel.thumbnailUrl.trim()) {
    return reel.thumbnailUrl.trim();
  }
  if (reel.moviePosterUrl && reel.moviePosterUrl.trim()) {
    return reel.moviePosterUrl.trim();
  }
  return deriveCloudinaryPosterUrl(reel.videoUrl);
}

export function resolveEffectiveReelQuality(
  selectedQuality: ReelVideoQuality,
  isLowDataActive: boolean
): '360p' | '720p' {
  if (selectedQuality === '360p') return '360p';
  if (selectedQuality === '720p') return '720p';
  return isLowDataActive ? '360p' : '720p';
}

export function getReelVideoUrlForQuality(
  url: string,
  selectedQuality: ReelVideoQuality,
  isLowDataActive: boolean
): string {
  if (!url || !url.includes('res.cloudinary.com') || !url.includes('/video/upload/')) {
    return url;
  }
  const effective = resolveEffectiveReelQuality(selectedQuality, isLowDataActive);
  const transform =
    effective === '360p'
      ? 'w_480,c_limit,q_auto:eco'
      : 'w_720,c_limit,q_auto:good';

  // Insert right after /video/upload/ without stripping version segments (/v123456/) or f_mp4
  if (url.includes(`/video/upload/${transform}/`)) {
    return url;
  }
  return url.replace('/video/upload/', `/video/upload/${transform}/`);
}

export async function extractVideoFirstFrameBlob(file: File): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return null;
  const objectUrl = URL.createObjectURL(file);

  return new Promise<Blob | null>((resolve) => {
    const video = document.createElement('video');
    let settled = false;

    const finish = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup errors
      }
      URL.revokeObjectURL(objectUrl);
      resolve(blob);
    };

    const timeoutId = window.setTimeout(() => finish(null), 4000);

    const drawCurrentFrame = () => {
      try {
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        if (vw <= 0 || vh <= 0) {
          finish(null);
          return;
        }
        const maxWidth = 720;
        const scale = vw > maxWidth ? maxWidth / vw : 1;
        const width = Math.max(1, Math.round(vw * scale));
        const height = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, width, height);
        canvas.toBlob(
          (blob) => finish(blob),
          'image/jpeg',
          0.82
        );
      } catch {
        finish(null);
      }
    };

    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    video.onloadeddata = () => {
      if (Number.isFinite(video.duration) && video.duration > 0.4) {
        video.onseeked = () => drawCurrentFrame();
        try {
          video.currentTime = Math.min(0.25, video.duration * 0.1);
        } catch {
          drawCurrentFrame();
        }
      } else {
        drawCurrentFrame();
      }
    };

    video.onerror = () => finish(null);
    video.src = objectUrl;
  });
}
