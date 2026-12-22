import type AgoraRTCType from 'agora-rtc-sdk-ng';

let agoraSdkPromise: Promise<typeof AgoraRTCType> | null = null;
const autoplayListeners = new Set<() => void>();
let autoplayHookAttached = false;

function attachAutoplayHook(sdk: typeof AgoraRTCType): void {
  if (autoplayHookAttached || typeof window === 'undefined') return;
  autoplayHookAttached = true;
  try {
    sdk.onAudioAutoplayFailed = () => {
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

export function loadAgoraRTC(): Promise<typeof AgoraRTCType> {
  if (!agoraSdkPromise) {
    agoraSdkPromise = import('agora-rtc-sdk-ng').then((mod) => {
      const sdk = mod.default;
      try {
        sdk.setLogLevel(3); // ERRORS only
      } catch {
        // Ignore non-browser environments
      }
      attachAutoplayHook(sdk);
      return sdk;
    });
  }
  return agoraSdkPromise;
}

export function registerAutoplayListener(listener: () => void): () => void {
  autoplayListeners.add(listener);
  return () => {
    autoplayListeners.delete(listener);
  };
}
