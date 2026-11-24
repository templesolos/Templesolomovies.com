import type { MusicTrack } from '../types/music';

export type MusicNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const MUSIC_NOTIFICATION_TAG = 'temple-music-playing';
let activeFallbackNotification: Notification | null = null;

function resolveNotificationIconUrl(rawUrl?: string): string {
  if (typeof window === 'undefined') return '/icons/icon-192.png';
  const fallback = `${window.location.origin}/icons/icon-192.png`;
  if (!rawUrl || !rawUrl.trim()) return fallback;
  try {
    return new URL(rawUrl, window.location.origin).toString();
  } catch {
    return fallback;
  }
}

export function getMusicNotificationPermission(): MusicNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return window.Notification.permission;
}

export async function requestMusicNotificationPermission(): Promise<MusicNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (window.Notification.permission !== 'default') {
    return window.Notification.permission;
  }
  try {
    const result = await window.Notification.requestPermission();
    return result;
  } catch {
    return window.Notification.permission;
  }
}

export async function clearNowPlayingNotification(): Promise<void> {
  if (activeFallbackNotification) {
    try {
      activeFallbackNotification.close();
    } catch {
      // Ignore already closed notification
    }
    activeFallbackNotification = null;
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.getNotifications === 'function') {
        const list = await reg.getNotifications({ tag: MUSIC_NOTIFICATION_TAG });
        for (const item of list) {
          item.close();
        }
      }
    } catch {
      // Ignore SW notification cleanup errors
    }
  }
}

export async function showNowPlayingNotification(options: {
  track: MusicTrack;
  playbackModeLabel: string;
}): Promise<boolean> {
  if (getMusicNotificationPermission() !== 'granted') {
    return false;
  }

  const { track, playbackModeLabel } = options;
  const title = `Now Playing · ${track.title}`;
  const body = `${track.artist}${track.album ? ` · ${track.album}` : ''} (${playbackModeLabel}) — Playing until paused`;
  const icon = resolveNotificationIconUrl(track.artworkUrl);
  const badge = resolveNotificationIconUrl('/icons/icon-192.png');

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && reg.active && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, {
          body,
          icon,
          badge,
          tag: MUSIC_NOTIFICATION_TAG,
          renotify: false,
          silent: true,
          requireInteraction: false,
          data: { trackId: track.id, url: '/' },
          actions: [
            { action: 'pause-music', title: 'Pause' },
            { action: 'next-track', title: 'Next' },
          ],
        } as NotificationOptions);
        return true;
      }
    } catch {
      // Fall back cleanly to standard Notification constructor
    }
  }

  try {
    if (activeFallbackNotification) {
      activeFallbackNotification.close();
      activeFallbackNotification = null;
    }
    const notif = new window.Notification(title, {
      body,
      icon,
      badge,
      tag: MUSIC_NOTIFICATION_TAG,
      silent: true,
    });
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore window focus errors
      }
    };
    activeFallbackNotification = notif;
    return true;
  } catch {
    return false;
  }
}
