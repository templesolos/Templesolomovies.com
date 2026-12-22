export interface HlsPlaybackAttachment {
  mode: 'native-hls' | 'hls-js' | 'mp4-fallback';
  destroy: () => void;
}

export async function attachAdaptiveHlsIfAvailable(params: {
  video: HTMLVideoElement;
  hlsUrl: string | null;
  fallbackMp4Url: string;
  onFallbackToMp4?: () => void;
}): Promise<HlsPlaybackAttachment> {
  const { video, hlsUrl, fallbackMp4Url, onFallbackToMp4 } = params;

  const fallback = (): HlsPlaybackAttachment => {
    if (video.src !== fallbackMp4Url) {
      video.src = fallbackMp4Url;
    }
    onFallbackToMp4?.();
    return { mode: 'mp4-fallback', destroy: () => {} };
  };

  if (!hlsUrl || !/\.m3u8(\?|$)/i.test(hlsUrl)) {
    return { mode: 'mp4-fallback', destroy: () => {} };
  }

  // Safari / iOS native HLS support
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    let fellBack = false;
    const onErr = () => {
      if (fellBack) return;
      fellBack = true;
      video.removeEventListener('error', onErr);
      if (video.src !== fallbackMp4Url) {
        video.src = fallbackMp4Url;
        video.load();
      }
      onFallbackToMp4?.();
    };
    video.addEventListener('error', onErr, { once: true });
    video.src = hlsUrl;
    return {
      mode: 'native-hls',
      destroy: () => {
        video.removeEventListener('error', onErr);
      },
    };
  }

  try {
    const mod = await import('hls.js');
    const Hls = mod.default;
    if (!Hls || !Hls.isSupported()) {
      return fallback();
    }

    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      startLevel: -1, // Automatic adaptive bitrate selection
      capLevelToPlayerSize: true,
      maxBufferLength: 30,
    });

    let destroyed = false;
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (destroyed || !data?.fatal) return;
      destroyed = true;
      try {
        hls.destroy();
      } catch {
        // Ignore teardown errors
      }
      if (video.src !== fallbackMp4Url) {
        video.src = fallbackMp4Url;
        video.load();
      }
      onFallbackToMp4?.();
    });

    hls.loadSource(hlsUrl);
    hls.attachMedia(video);

    return {
      mode: 'hls-js',
      destroy: () => {
        destroyed = true;
        try {
          hls.destroy();
        } catch {
          // Ignore teardown errors
        }
      },
    };
  } catch {
    return fallback();
  }
}
