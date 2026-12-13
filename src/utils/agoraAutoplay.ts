import AgoraRTC from 'agora-rtc-sdk-ng';

const autoplayListeners = new Set<() => void>();
let listenerRegistered = false;

function ensureGlobalAutoplayHook(): void {
  if (listenerRegistered || typeof window === 'undefined') return;
  listenerRegistered = true;
  try {
    AgoraRTC.onAudioAutoplayFailed = () => {
      for (const cb of autoplayListeners) {
        try {
          cb();
        } catch {
          // Ignore subscriber errors
        }
      }
    };
  } catch {
    // Ignore non-browser environments
  }
}

/**
 * Registers a non-destructive subscriber for AgoraRTC.onAudioAutoplayFailed so
 * concurrent 1:1/group call audio and game voice rooms never overwrite each other.
 */
export function subscribeAgoraAudioAutoplayFailed(listener: () => void): () => void {
  ensureGlobalAutoplayHook();
  autoplayListeners.add(listener);
  return () => {
    autoplayListeners.delete(listener);
  };
}
