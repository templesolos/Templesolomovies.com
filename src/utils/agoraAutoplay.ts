import { registerAutoplayListener } from './loadAgoraRtc';

/**
 * Registers a non-destructive subscriber for AgoraRTC.onAudioAutoplayFailed so
 * concurrent 1:1/group call audio and game voice rooms never overwrite each other.
 * Attaches lazily once the Agora SDK chunk is loaded.
 */
export function subscribeAgoraAudioAutoplayFailed(listener: () => void): () => void {
  return registerAutoplayListener(listener);
}
