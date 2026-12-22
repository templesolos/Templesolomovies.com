import type { ReelPost } from '../types/cinema';

export type ReelVideoQuality = '360p' | '720p' | 'original';

export const REEL_360P_TRANSFORM = 'w_480,c_limit,q_auto:eco';
export const REEL_720P_TRANSFORM = 'w_720,c_limit,q_auto:good';
const KNOWN_REEL_TRANSFORMS = [
  REEL_360P_TRANSFORM,
  REEL_720P_TRANSFORM,
];

const VIDEO_EXT_REGEX = /\.(mp4|mov|webm|m4v|avi|mkv|3gp|ts|flv|wmv)(\?.*)?$/i;
const CAMERA_FILENAME_PREFIX_REGEX =
  /^(vid|img|mvi|mov|dsc|dcim|screen[_\s-]?recording|whatsapp[_\s-]?(video|image)|inshot|capcut|trimmed|clip|output)[_\s-]?\d+/i;
const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

function isCloudinaryVideoUrl(url?: string | null): url is string {
  return Boolean(
    url &&
      typeof url === 'string' &&
      url.includes('res.cloudinary.com') &&
      url.includes('/video/upload/')
  );
}

export function stripReelVideoTransform(url: string): string {
  if (!isCloudinaryVideoUrl(url)) return url;
  for (const transform of KNOWN_REEL_TRANSFORMS) {
    const token = `/video/upload/${transform}/`;
    if (url.includes(token)) {
      return url.replace(token, '/video/upload/');
    }
  }
  return url;
}

export function hasBaked360pReelTransform(url?: string | null): boolean {
  return Boolean(
    isCloudinaryVideoUrl(url) &&
      url.includes(`/video/upload/${REEL_360P_TRANSFORM}/`)
  );
}

export function applyUploaderReelQuality(
  url: string,
  quality: ReelVideoQuality
): string {
  if (!isCloudinaryVideoUrl(url)) return url;
  const base = stripReelVideoTransform(url);
  if (quality === '360p') {
    return base.replace('/video/upload/', `/video/upload/${REEL_360P_TRANSFORM}/`);
  }
  if (quality === '720p') {
    return base.replace('/video/upload/', `/video/upload/${REEL_720P_TRANSFORM}/`);
  }
  // 'original' preserves the exact video uploaded by the creator
  return base;
}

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
  if (!isCloudinaryVideoUrl(videoUrl)) {
    return undefined;
  }
  const stripped = stripReelVideoTransform(videoUrl);
  const [baseWithQuery] = stripped.split('#');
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
  _isLowDataActive = false
): '360p' | '720p' {
  // Always default to 360p automatically unless the viewer explicitly selects 720p
  return selectedQuality === '720p' ? '720p' : '360p';
}

export function getReelVideoUrlForQuality(
  url: string,
  selectedQuality: ReelVideoQuality,
  _isLowDataActive = false
): string {
  if (!isCloudinaryVideoUrl(url)) {
    return url;
  }
  const effective = resolveEffectiveReelQuality(selectedQuality);
  const base = stripReelVideoTransform(url);
  const transform =
    effective === '720p' ? REEL_720P_TRANSFORM : REEL_360P_TRANSFORM;
  return base.replace('/video/upload/', `/video/upload/${transform}/`);
}

export function getReelVideoFallbackUrl(
  storedUrl: string,
  failedSrc: string
): string | null {
  if (!isCloudinaryVideoUrl(storedUrl)) return null;
  const base = stripReelVideoTransform(storedUrl);
  const url360 = base.replace('/video/upload/', `/video/upload/${REEL_360P_TRANSFORM}/`);
  const url720 = base.replace('/video/upload/', `/video/upload/${REEL_720P_TRANSFORM}/`);
  // If 720p fails, automatically step down to 360p
  if (failedSrc === url720) {
    return url360;
  }
  // If 360p fails, try the untouched base stream
  if (failedSrc === url360 && base !== url360) {
    return base;
  }
  if (failedSrc === base && url360 !== base) {
    return url360;
  }
  return null;
}

export function describeVideoPlaybackError(
  mediaError?: { code?: number; message?: string } | null
): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline. Reconnect and tap retry.';
  }
  switch (mediaError?.code) {
    case 1:
      return 'Playback was interrupted. Tap to retry.';
    case 2:
      return 'Network hiccup while loading video. Tap to retry.';
    case 3:
      return 'This device had trouble decoding the video. Tap to retry.';
    case 4:
      return 'Video format could not be played. Tap to retry.';
    default:
      return "Couldn't load video. Tap to retry.";
  }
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
