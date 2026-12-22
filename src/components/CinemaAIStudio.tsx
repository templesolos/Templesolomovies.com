import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  Sparkles,
  Search,
  Mic,
  MicOff,
  FileAudio,
  Send,
  Globe,
  ExternalLink,
  Volume2,
  Square,
  Upload,
  Copy,
  Check,
  Radio,
  AlertTriangle,
  WifiOff,
  RotateCcw,
} from 'lucide-react';
import { useLanguage } from '../contexts/LanguageContext';
import { useMusicPlayer } from '../contexts/MusicPlayerContext';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getApiBaseUrl, resolveApiUrl, resolveWsUrl } from '../services/cloudinary';
import { downsampleFloat32, float32ToPcmBase64, pcmBase64ToFloat32 } from '../utils/liveAudio';

type StudioTab = 'chat' | 'voice' | 'transcribe';

interface ChatSource {
  title: string;
  uri: string;
}

interface GeminiChatEntry {
  id: string;
  role: 'user' | 'model';
  text: string;
  sources?: ChatSource[];
  failed?: boolean;
}

interface VoiceTranscriptItem {
  id: string;
  speaker: 'you' | 'gemini';
  text: string;
}

const LIVE_VOICES = ['Zephyr', 'Kore', 'Puck', 'Charon', 'Fenrir'] as const;

function formatMicPermissionError(err: unknown): string {
  const errName = err instanceof DOMException || err instanceof Error ? err.name : '';
  const rawMessage = err instanceof Error ? err.message : '';
  const lower = `${errName} ${rawMessage}`.toLowerCase();

  if (
    errName === 'NotAllowedError' ||
    errName === 'PermissionDeniedError' ||
    lower.includes('overlay') ||
    lower.includes('denied') ||
    lower.includes('dismissed')
  ) {
    return 'Microphone permission was blocked. If your phone warns about a screen overlay or blocks the prompt, close any floating bubbles/widgets on your screen or allow Microphone in browser site settings, then tap Retry.';
  }
  if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
    return 'No microphone was detected on this device.';
  }
  if (errName === 'NotReadableError' || errName === 'TrackStartError') {
    return 'Your microphone is currently in use by another app or call. Close the other app and try again.';
  }
  if (errName === 'SecurityError') {
    return 'Microphone access requires HTTPS or opening Temple Cinema in its own full browser tab.';
  }
  return rawMessage || 'Microphone access is required for voice conversation.';
}

export function CinemaAIStudio() {
  const { t } = useLanguage();
  const { setBusyActivity, isInIframe } = usePWAInstall();
  const { pauseMusic } = useMusicPlayer();
  const [isRequestingMicPermission, setIsRequestingMicPermission] = useState(false);
  const [activeTab, setActiveTab] = useState<StudioTab>(() =>
    typeof window !== 'undefined' && window.location.hash === '#ai-transcribe' ? 'transcribe' : 'chat'
  );

  useEffect(() => {
    const onSwitchTab = (e: Event) => {
      const detail = (e as CustomEvent<StudioTab>).detail;
      if (detail === 'chat' || detail === 'voice' || detail === 'transcribe') {
        setActiveTab(detail);
      }
    };
    const onHashChange = () => {
      if (window.location.hash === '#ai-transcribe') {
        setActiveTab('transcribe');
      }
    };
    window.addEventListener('temple-open-ai-tab', onSwitchTab);
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('temple-open-ai-tab', onSwitchTab);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  // --- Tab 1: Search Grounded Chat ---
  const [chatHistory, setChatHistory] = useState<GeminiChatEntry[]>([
    {
      id: 'welcome',
      role: 'model',
      text: 'Ask about recent films, directors, box-office numbers, cinema trivia, or chess openings. Responses are grounded with live Google Search.',
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatStatus, setChatStatus] = useState<'idle' | 'connecting' | 'thinking' | 'error'>('idle');
  const [chatError, setChatError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );
  const chatFeedRef = useRef<HTMLDivElement | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const chatHistoryRef = useRef(chatHistory);
  chatHistoryRef.current = chatHistory;
  const pendingChatRetryRef = useRef<{ prompt: string; failedUserId?: string } | null>(null);
  const chatLoading = chatStatus === 'connecting' || chatStatus === 'thinking';

  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight;
    }
  }, [chatHistory.length, chatStatus]);

  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
    };
  }, []);

  const sendSearchChat = useCallback(
    async (promptText: string, retryFailedUserId?: string) => {
      const trimmed = promptText.trim();
      if (!trimmed || chatAbortRef.current) return;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setIsOnline(false);
        const failUserId = retryFailedUserId || `u-${Date.now()}`;
        if (!retryFailedUserId) {
          setChatHistory((prev) => [
            ...prev,
            { id: failUserId, role: 'user', text: trimmed, failed: true },
          ]);
          setChatInput('');
        }
        pendingChatRetryRef.current = { prompt: trimmed, failedUserId: failUserId };
        setChatStatus('error');
        setChatError("You're offline. We'll reconnect automatically when your network returns.");
        return;
      }

      const userMsgId = retryFailedUserId || `u-${Date.now()}`;
      const prompt = trimmed;

      if (retryFailedUserId) {
        setChatHistory((prev) =>
          prev.map((m) => (m.id === retryFailedUserId ? { ...m, failed: false } : m))
        );
      } else {
        setChatHistory((prev) => [
          ...prev,
          { id: userMsgId, role: 'user', text: trimmed },
        ]);
        setChatInput('');
      }

      setChatStatus('thinking');
      setChatError(null);
      pendingChatRetryRef.current = null;

      const controller = new AbortController();
      chatAbortRef.current = controller;
      const modelMsgId = `m-${Date.now()}`;

      try {
        const res = await fetch('/api/gemini', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt }),
          signal: controller.signal,
        });

        const rawText = await res.text();
        let data: { text?: string; reply?: string; error?: string; sources?: ChatSource[] } = {};
        try {
          data = rawText ? (JSON.parse(rawText) as typeof data) : {};
        } catch {
          data = {};
        }

        if (!res.ok) {
          const isHtmlFallback =
            rawText.toLowerCase().includes('<!doctype html') || rawText.includes('<div id="root">');
          const serverError =
            data?.error ||
            (!isHtmlFallback && rawText.trim() ? rawText.trim() : '') ||
            `Gemini AI request failed (${res.status}).`;
          throw new Error(serverError);
        }

        const replyText = (data?.text ?? data?.reply ?? '').trim();
        if (!replyText) {
          throw new Error(data?.error || 'Gemini AI returned an empty response.');
        }

        setChatHistory((prev) => [
          ...prev,
          {
            id: modelMsgId,
            role: 'model',
            text: replyText,
            sources: Array.isArray(data.sources) ? data.sources : undefined,
          },
        ]);
        setChatStatus('idle');
      } catch (err) {
        if (controller.signal.aborted && err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        console.error('Gemini AI studio chat error:', err);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setIsOnline(false);
          pendingChatRetryRef.current = { prompt: trimmed, failedUserId: userMsgId };
        }
        setChatStatus('error');
        setChatHistory((prev) =>
          prev.map((m) => (m.id === userMsgId ? { ...m, failed: true } : m))
        );
        setChatError(err instanceof Error ? err.message : 'Unable to reach AI chat service.');
      } finally {
        if (chatAbortRef.current === controller) {
          chatAbortRef.current = null;
        }
      }
    },
    []
  );

  useEffect(() => {
    const onOffline = () => setIsOnline(false);
    const onOnline = () => {
      setIsOnline(true);
      const pending = pendingChatRetryRef.current;
      if (pending && !chatAbortRef.current) {
        pendingChatRetryRef.current = null;
        void sendSearchChat(pending.prompt, pending.failedUserId);
      } else {
        setChatStatus((prev) => (prev === 'error' ? 'idle' : prev));
      }
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, [sendSearchChat]);

  // --- Tab 2: Live Voice Conversation (16kHz input PCM -> 24kHz output PCM) ---
  const [selectedVoice, setSelectedVoice] = useState<string>('Zephyr');
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceTextDraft, setVoiceTextDraft] = useState('');
  const [voiceLog, setVoiceLog] = useState<VoiceTranscriptItem[]>([]);

  const liveWsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const muteGainNodeRef = useRef<GainNode | null>(null);
  const liveReadyTimeoutRef = useRef<number | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeAudioSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const isLiveReadyRef = useRef(false);
  const hadVoiceErrorRef = useRef(false);

  const clearPlaybackQueue = useCallback(() => {
    for (const src of activeAudioSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped buffer
      }
    }
    activeAudioSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextPlayTimeRef.current = outputCtxRef.current.currentTime;
    } else {
      nextPlayTimeRef.current = 0;
    }
  }, []);

  const stopVoiceSession = useCallback(
    (preserveError = false) => {
      if (liveReadyTimeoutRef.current !== null) {
        window.clearTimeout(liveReadyTimeoutRef.current);
        liveReadyTimeoutRef.current = null;
      }
      isLiveReadyRef.current = false;
      clearPlaybackQueue();
      if (processorRef.current) {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
        processorRef.current = null;
      }
      if (muteGainNodeRef.current) {
        muteGainNodeRef.current.disconnect();
        muteGainNodeRef.current = null;
      }
      if (sourceNodeRef.current) {
        sourceNodeRef.current.disconnect();
        sourceNodeRef.current = null;
      }
      if (micStreamRef.current) {
        for (const track of micStreamRef.current.getTracks()) {
          track.stop();
        }
        micStreamRef.current = null;
      }
      if (inputCtxRef.current) {
        void inputCtxRef.current.close().catch(() => {});
        inputCtxRef.current = null;
      }
      if (outputCtxRef.current) {
        void outputCtxRef.current.close().catch(() => {});
        outputCtxRef.current = null;
      }
      if (liveWsRef.current) {
        const ws = liveWsRef.current;
        liveWsRef.current = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      }
      if (!preserveError) {
        setVoiceStatus('idle');
      }
    },
    [clearPlaybackQueue]
  );

  useEffect(() => {
    return () => {
      stopVoiceSession();
    };
  }, [stopVoiceSession]);

  const appendVoiceTranscript = (speaker: 'you' | 'gemini', chunkText: string) => {
    const clean = chunkText.trim();
    if (!clean) return;
    setVoiceLog((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: `${last.text} ${clean}`.trim() },
        ];
      }
      return [...prev.slice(-30), { id: `vt-${Date.now()}-${Math.random()}`, speaker, text: clean }];
    });
  };

  const play24kPcmChunk = (base64Pcm: string) => {
    const outCtx = outputCtxRef.current;
    if (!outCtx) return;
    if (outCtx.state === 'suspended') {
      void outCtx.resume();
    }

    const floatSamples = pcmBase64ToFloat32(base64Pcm);
    if (floatSamples.length === 0) return;

    const buffer = outCtx.createBuffer(1, floatSamples.length, 24000);
    buffer.getChannelData(0).set(floatSamples);

    const src = outCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(outCtx.destination);

    const now = outCtx.currentTime;
    const startAt = Math.max(now + 0.02, nextPlayTimeRef.current);
    src.start(startAt);
    nextPlayTimeRef.current = startAt + buffer.duration;

    activeAudioSourcesRef.current.add(src);
    src.onended = () => {
      activeAudioSourcesRef.current.delete(src);
    };
  };

  const prepareCleanViewportForMic = useCallback(() => {
    pauseMusic();
    flushSync(() => {
      setIsRequestingMicPermission(true);
      setBusyActivity('mic', true);
    });
  }, [pauseMusic, setBusyActivity]);

  const startVoiceSession = async () => {
    if (voiceStatus === 'connecting' || voiceStatus === 'live') return;
    setVoiceError(null);
    hadVoiceErrorRef.current = false;
    isLiveReadyRef.current = false;

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is not available in this browser.');
      }
      prepareCleanViewportForMic();
      setVoiceStatus('connecting');
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } finally {
        setIsRequestingMicPermission(false);
      }
      micStreamRef.current = stream;

      let inputCtx: AudioContext;
      try {
        inputCtx = new AudioContext({ sampleRate: 16000 });
      } catch {
        inputCtx = new AudioContext();
      }
      let outputCtx: AudioContext;
      try {
        outputCtx = new AudioContext({ sampleRate: 24000 });
      } catch {
        outputCtx = new AudioContext();
      }
      await inputCtx.resume().catch(() => {});
      await outputCtx.resume().catch(() => {});

      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextPlayTimeRef.current = outputCtx.currentTime;

      const ws = new WebSocket(
        resolveWsUrl(`/ws/live?voice=${encodeURIComponent(selectedVoice)}`)
      );
      liveWsRef.current = ws;

      liveReadyTimeoutRef.current = window.setTimeout(() => {
        if (!isLiveReadyRef.current && liveWsRef.current === ws) {
          hadVoiceErrorRef.current = true;
          setVoiceError('Live voice connection timed out. Check your network or server AI configuration.');
          setVoiceStatus('error');
          stopVoiceSession(true);
        }
      }, 12_000);

      ws.onopen = () => {
        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        // Zero-gain node keeps ScriptProcessor ticking without playing raw mic audio out of speakers (echo loop)
        const muteGain = inputCtx.createGain();
        muteGain.gain.value = 0;

        sourceNodeRef.current = source;
        processorRef.current = processor;
        muteGainNodeRef.current = muteGain;

        processor.onaudioprocess = (e) => {
          if (liveWsRef.current?.readyState !== WebSocket.OPEN || !isLiveReadyRef.current) return;
          try {
            const resampled = downsampleFloat32(
              e.inputBuffer.getChannelData(0),
              inputCtx.sampleRate,
              16000
            );
            const pcmBase64 = float32ToPcmBase64(resampled);
            liveWsRef.current.send(JSON.stringify({ audio: pcmBase64 }));
          } catch {
            // Ignore transient closed-socket write races
          }
        };

        source.connect(processor);
        processor.connect(muteGain);
        muteGain.connect(inputCtx.destination);
      };

      ws.onmessage = (event) => {
        if (typeof event.data !== 'string') return;
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            data?: string;
            text?: string;
            message?: string;
          };
          if (msg.type === 'ready') {
            if (liveReadyTimeoutRef.current !== null) {
              window.clearTimeout(liveReadyTimeoutRef.current);
              liveReadyTimeoutRef.current = null;
            }
            isLiveReadyRef.current = true;
            setVoiceStatus('live');
          } else if (msg.type === 'audio' && msg.data) {
            play24kPcmChunk(msg.data);
          } else if (msg.type === 'input_transcript' && msg.text) {
            appendVoiceTranscript('you', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            appendVoiceTranscript('gemini', msg.text);
          } else if (msg.type === 'interrupted') {
            clearPlaybackQueue();
          } else if (msg.type === 'error') {
            hadVoiceErrorRef.current = true;
            setVoiceError(msg.message || 'Voice conversation error.');
            setVoiceStatus('error');
            stopVoiceSession(true);
          } else if (msg.type === 'closed') {
            stopVoiceSession(hadVoiceErrorRef.current);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      const isUnlinkedVercelHost = () =>
        typeof window !== 'undefined' &&
        window.location.hostname.toLowerCase().endsWith('.vercel.app') &&
        !getApiBaseUrl();

      ws.onerror = () => {
        hadVoiceErrorRef.current = true;
        setVoiceError(
          isUnlinkedVercelHost()
            ? 'Real-time AI voice needs a live WebSocket server (Vercel serverless does not support WebSockets). Deploy server.ts on Railway, Render, or Cloud Run and set VITE_API_BASE_URL in Vercel.'
            : 'Could not connect to the live voice server.'
        );
        setVoiceStatus('error');
        stopVoiceSession(true);
      };

      ws.onclose = () => {
        if (liveWsRef.current === ws) {
          if (!isLiveReadyRef.current && !hadVoiceErrorRef.current) {
            hadVoiceErrorRef.current = true;
            setVoiceError(
              isUnlinkedVercelHost()
                ? 'Real-time AI voice needs a live WebSocket server (Vercel serverless does not support WebSockets). Deploy server.ts on Railway, Render, or Cloud Run and set VITE_API_BASE_URL in Vercel.'
                : 'Live voice session closed before connecting.'
            );
            setVoiceStatus('error');
          }
          stopVoiceSession(hadVoiceErrorRef.current);
        }
      };
    } catch (err) {
      hadVoiceErrorRef.current = true;
      setIsRequestingMicPermission(false);
      setVoiceError(formatMicPermissionError(err));
      setVoiceStatus('error');
      stopVoiceSession(true);
    }
  };

  const handleSendVoiceText = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = voiceTextDraft.trim();
    if (!clean || liveWsRef.current?.readyState !== WebSocket.OPEN) return;
    try {
      liveWsRef.current.send(JSON.stringify({ text: clean }));
      appendVoiceTranscript('you', clean);
      setVoiceTextDraft('');
    } catch {
      setVoiceError('Could not send text prompt — voice session disconnected.');
    }
  };

  // --- Tab 3: Audio Transcription (gemini-3.5-transcribe) ---
  const [selectedAudioFile, setSelectedAudioFile] = useState<File | null>(null);
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [transcribeError, setTranscribeError] = useState<string | null>(null);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(reader.error || new Error('Could not read audio file.'));
      reader.readAsDataURL(blob);
    });

  const transcribeFileOrBlob = async (blob: Blob, filename: string) => {
    if (!blob || blob.size === 0) {
      setTranscribeError('Selected audio file is empty (0 bytes).');
      return;
    }
    if (blob.size > 50 * 1024 * 1024) {
      setTranscribeError('Audio file exceeds the 50 MB transcription limit. Please choose a shorter clip.');
      return;
    }
    const isUnlinkedVercel =
      typeof window !== 'undefined' &&
      window.location.hostname.toLowerCase().endsWith('.vercel.app') &&
      !getApiBaseUrl();
    const useJsonPayload = blob.size <= 3.1 * 1024 * 1024;
    if (isUnlinkedVercel && !useJsonPayload) {
      setTranscribeError(
        'Audio clips on Vercel serverless must be under ~3 MB. Upload a shorter clip or connect your Node server via VITE_API_BASE_URL.'
      );
      return;
    }
    setTranscribing(true);
    setTranscribeError(null);
    try {
      let res: Response;
      if (useJsonPayload) {
        const audioBase64 = await blobToBase64(blob);
        res = await fetch(resolveApiUrl('/api/ai/transcribe'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64,
            mimeType: blob.type || 'audio/webm',
            fileName: filename || 'audio-clip.webm',
          }),
        });
      } else {
        const formData = new FormData();
        formData.append('audio', blob, filename || 'audio-clip.webm');
        res = await fetch(resolveApiUrl('/api/ai/transcribe'), {
          method: 'POST',
          body: formData,
        });
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const rawText = await res.text();
      if (!contentType.includes('application/json') && (contentType.includes('text/html') || rawText.includes('<div id="root">'))) {
        throw new Error(
          'Audio transcription server is unavailable on this static host. Configure VITE_API_BASE_URL or use the full Temple Cinema server.'
        );
      }
      let data: { transcript?: string; error?: string } = {};
      try {
        data = rawText ? (JSON.parse(rawText) as { transcript?: string; error?: string }) : {};
      } catch {
        data = {
          error:
            res.status === 413
              ? 'Audio file exceeded server proxy upload limit. Please trim or compress the clip and try again.'
              : `Server error (${res.status}) while transcribing audio.`,
        };
      }
      if (!res.ok) {
        throw new Error(data.error || `Transcription failed (HTTP ${res.status}).`);
      }
      setTranscript(data.transcript?.trim() || '(No speech detected in audio.)');
    } catch (err) {
      setTranscribeError(err instanceof Error ? err.message : 'Unable to transcribe audio.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleStartClipRecording = async () => {
    setTranscribeError(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Audio recording is not supported on this browser. You can still upload an audio file.');
      }
      prepareCleanViewportForMic();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } finally {
        setIsRequestingMicPermission(false);
      }
      const preferredMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredMimes.find((m) => MediaRecorder.isTypeSupported(m))
          : undefined;
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      recorder.onerror = () => {
        for (const track of stream.getTracks()) track.stop();
        setIsRecordingClip(false);
        setTranscribeError('Microphone recording encountered an error.');
      };

      recorder.onstop = () => {
        for (const track of stream.getTracks()) track.stop();
        const mime = recorder.mimeType || chosenMime || 'audio/webm';
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(recordedChunksRef.current, { type: mime });
        if (blob.size === 0) {
          setTranscribeError('No audio was captured. Please hold record for at least 1 second.');
          return;
        }
        const recordedFile = new File([blob], `mic-clip-${Date.now()}.${ext}`, { type: mime });
        setSelectedAudioFile(recordedFile);
        void transcribeFileOrBlob(blob, recordedFile.name);
      };

      recorder.start(250);
      setIsRecordingClip(true);
    } catch (err) {
      setIsRequestingMicPermission(false);
      setTranscribeError(formatMicPermissionError(err));
    }
  };

  const handleStopClipRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecordingClip(false);
  };

  const handleCopyTranscript = async () => {
    if (!transcript) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(transcript);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = transcript;
        textarea.setAttribute('readonly', 'true');
        textarea.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 2000);
    } catch {
      setTranscribeError('Clipboard permission blocked in this browser. Select and copy the text manually.');
    }
  };

  useEffect(() => {
    return () => {
      const recorder = mediaRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.onstop = null;
          recorder.stop();
          recorder.stream?.getTracks().forEach((track) => track.stop());
        } catch {
          // Ignore unmount cleanup errors
        }
      }
    };
  }, []);

  useEffect(() => {
    const micActive =
      isRequestingMicPermission ||
      voiceStatus === 'connecting' ||
      voiceStatus === 'live' ||
      isRecordingClip;
    setBusyActivity('mic', micActive);
    return () => {
      setBusyActivity('mic', false);
    };
  }, [isRequestingMicPermission, voiceStatus, isRecordingClip, setBusyActivity]);

  return (
    <section
      id="ai-studio"
      aria-label={t('aiStudioTitle')}
      className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 pb-10"
    >
      <div className="rounded-xl border border-[#27272A] bg-[#111114] overflow-hidden">
        {/* Header & Tab Strip */}
        <div className="border-b border-[#27272A] px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-wider text-[#E5A93B]">
              {t('aiStudioEyebrow')}
            </p>
            <h2 className="font-display text-xl font-bold text-[#FAFAFA] flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[#E5A93B]" aria-hidden="true" />
              <span>{t('aiStudioTitle')}</span>
            </h2>
            <p className="text-xs text-[#A1A1AA] mt-0.5">{t('aiStudioSubtitle')}</p>
          </div>

          <div
            role="tablist"
            aria-label={t('aiStudioTitle')}
            className="inline-flex rounded-lg border border-[#27272A] bg-[#09090B] p-1 gap-1 self-start md:self-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'chat'}
              onClick={() => setActiveTab('chat')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'chat'
                  ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('aiTabSearchChat')}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'voice'}
              onClick={() => setActiveTab('voice')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'voice'
                  ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('aiTabVoice')}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'transcribe'}
              onClick={() => setActiveTab('transcribe')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === 'transcribe'
                  ? 'bg-[#E5A93B] text-[#09090B] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <FileAudio className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('aiTabTranscribe')}</span>
            </button>
          </div>
        </div>

        {/* Panel 1: Gemini Search Grounded Chat Bot */}
        {activeTab === 'chat' && (
          <div className="p-5 space-y-4">
            {!isOnline && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-200"
              >
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>You&apos;re offline — chat history is preserved and will reconnect automatically.</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {[
                'Best Sci-Fi films releasing in 2026',
                'Who won Best Picture at the latest Oscars?',
                'Top 3 chess openings for aggressive black counterplay',
              ].map((presetQ) => (
                <button
                  key={presetQ}
                  type="button"
                  onClick={() => void sendSearchChat(presetQ)}
                  className="min-h-[48px] rounded-lg border border-[#27272A] bg-[#18181B] px-3 py-1.5 text-xs text-[#D4D4D8] hover:border-[#E5A93B]/60 hover:text-[#FAFAFA] transition-colors cursor-pointer"
                >
                  <Search className="inline h-3 w-3 text-[#E5A93B] mr-1.5" aria-hidden="true" />
                  {presetQ}
                </button>
              ))}
            </div>

            <div
              ref={chatFeedRef}
              className="h-80 overflow-y-auto rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-4"
            >
              {chatHistory.map((entry) => (
                <div
                  key={entry.id}
                  className={`flex flex-col ${
                    entry.role === 'user' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                      entry.role === 'user'
                        ? entry.failed
                          ? 'bg-red-500/20 border border-red-500/50 text-red-100 font-medium'
                          : 'bg-[#E5A93B] text-[#09090B] font-medium'
                        : 'border border-[#27272A] bg-[#141418] text-[#E4E4E7]'
                    }`}
                  >
                    {entry.text}
                  </div>
                  {entry.failed && (
                    <button
                      type="button"
                      disabled={chatLoading}
                      onClick={() => void sendSearchChat(entry.text, entry.id)}
                      className="mt-2 min-h-[48px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-[#18181B] px-3.5 py-2 text-xs font-semibold text-[#E5A93B] hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  )}

                  {entry.sources && entry.sources.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2 max-w-[85%]">
                      {entry.sources.slice(0, 5).map((src) => (
                        <a
                          key={src.uri}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-[#27272A] bg-[#18181B] px-2.5 py-1 text-[11px] text-[#E5A93B] hover:border-[#E5A93B]/60 transition-colors"
                        >
                          <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span className="max-w-[200px] truncate">{src.title}</span>
                          <ExternalLink className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              ))}

              {chatLoading && (
                <div className="text-xs text-[#A1A1AA] font-mono">
                  {chatStatus === 'connecting'
                    ? 'Connecting to Gemini AI...'
                    : 'Searching Google & generating response...'}
                </div>
              )}
            </div>

            {chatError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
              >
                <span>{chatError}</span>
                {(() => {
                  const lastFailed = [...chatHistory].reverse().find((m) => m.failed);
                  if (!lastFailed) return null;
                  return (
                    <button
                      type="button"
                      disabled={chatLoading}
                      onClick={() => void sendSearchChat(lastFailed.text, lastFailed.id)}
                      className="min-h-[48px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3.5 py-2 text-xs font-bold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  );
                })()}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendSearchChat(chatInput);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask anything — grounded with live Google Search data..."
                className="flex-1 min-h-[48px] rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-base sm:text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatInput.trim()}
                className="min-h-[48px] inline-flex items-center gap-2 rounded-lg bg-[#E5A93B] px-4 py-2.5 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Ask AI</span>
              </button>
            </form>
          </div>
        )}

        {/* Panel 2: Real-Time Voice Conversation */}
        {activeTab === 'voice' && (
          <div className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-[#27272A] bg-[#09090B] p-4">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
                    voiceStatus === 'live'
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                      : 'border-[#27272A] bg-[#18181B] text-[#E5A93B]'
                  }`}
                >
                  <Volume2 className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-[#FAFAFA]">
                    Real-Time Cinema Voice Assistant
                  </p>
                  <p className="text-xs text-[#A1A1AA]">
                    {voiceStatus === 'live'
                      ? `Live duplex audio active (${selectedVoice} · 16kHz in / 24kHz out)`
                      : voiceStatus === 'connecting'
                      ? 'Connecting microphone and live audio session...'
                      : 'Start a low-latency spoken conversation directly from your microphone.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5">
                <select
                  value={selectedVoice}
                  disabled={voiceStatus === 'live' || voiceStatus === 'connecting'}
                  onChange={(e) => setSelectedVoice(e.target.value)}
                  aria-label="Assistant voice"
                  className="rounded-lg border border-[#27272A] bg-[#111114] px-3 py-2 text-xs text-[#FAFAFA] disabled:opacity-50"
                >
                  {LIVE_VOICES.map((v) => (
                    <option key={v} value={v}>
                      Voice: {v}
                    </option>
                  ))}
                </select>

                {voiceStatus === 'live' || voiceStatus === 'connecting' ? (
                  <button
                    type="button"
                    onClick={() => stopVoiceSession(false)}
                    className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 whitespace-nowrap cursor-pointer"
                  >
                    <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>End Call</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void startVoiceSession()}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#E5A93B] px-4 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] whitespace-nowrap cursor-pointer"
                  >
                    <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Start Voice Chat</span>
                  </button>
                )}
              </div>
            </div>

            {voiceError && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-100 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 text-red-300 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">{voiceError}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    onClick={() => void startVoiceSession()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#E5A93B] px-3 py-1.5 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] cursor-pointer"
                  >
                    <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Retry Voice Permission</span>
                  </button>
                  {isInIframe && typeof window !== 'undefined' && (
                    <a
                      href={window.location.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-[#09090B] px-3 py-1.5 text-xs font-semibold text-[#E5A93B] hover:bg-[#18181B]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Open Full Browser Tab</span>
                    </a>
                  )}
                </div>
              </div>
            )}

            <div className="h-64 overflow-y-auto rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-3">
              {voiceLog.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-[#71717A] text-center">
                  Press Start Voice Chat and speak naturally — live transcripts of both speakers appear here.
                </div>
              ) : (
                voiceLog.map((item) => (
                  <div
                    key={item.id}
                    className={`flex flex-col ${
                      item.speaker === 'you' ? 'items-end' : 'items-start'
                    }`}
                  >
                    <span className="text-[10px] font-mono uppercase text-[#71717A] mb-1">
                      {item.speaker === 'you' ? 'You' : selectedVoice}
                    </span>
                    <div
                      className={`max-w-[82%] rounded-xl px-3.5 py-2 text-xs leading-relaxed ${
                        item.speaker === 'you'
                          ? 'bg-[#E5A93B] text-[#09090B] font-medium'
                          : 'border border-[#27272A] bg-[#141418] text-[#E4E4E7]'
                      }`}
                    >
                      {item.text}
                    </div>
                  </div>
                ))
              )}
            </div>

            {voiceStatus === 'live' && (
              <form onSubmit={handleSendVoiceText} className="flex items-center gap-2">
                <input
                  type="text"
                  value={voiceTextDraft}
                  onChange={(e) => setVoiceTextDraft(e.target.value)}
                  placeholder="Or type a message into the active voice session..."
                  className="flex-1 rounded-lg border border-[#27272A] bg-[#09090B] px-3.5 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!voiceTextDraft.trim()}
                  className="rounded-lg border border-[#27272A] bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#E5A93B] disabled:opacity-40 cursor-pointer"
                >
                  Send Text
                </button>
              </form>
            )}
          </div>
        )}

        {/* Panel 3: Audio Transcription (gemini-3.5-transcribe) */}
        {activeTab === 'transcribe' && (
          <div className="p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-[#27272A] bg-[#09090B] p-4 space-y-3">
                <p className="text-sm font-semibold text-[#FAFAFA]">
                  Record or Upload Audio
                </p>
                <p className="text-xs text-[#A1A1AA]">
                  Record a voice note from your microphone or select an MP3, WAV, M4A, OGG, or WEBM file for accurate AI transcription.
                </p>

                <div className="flex flex-wrap items-center gap-2.5">
                  {isRecordingClip ? (
                    <button
                      type="button"
                      onClick={handleStopClipRecording}
                      className="inline-flex items-center gap-2 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                    >
                      <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>Stop & Transcribe</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={transcribing}
                      onClick={() => void handleStartClipRecording()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#E5A93B] px-3.5 py-2 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
                    >
                      <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Record Clip</span>
                    </button>
                  )}

                  <label className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#27272A] bg-[#18181B] px-3.5 py-2 text-xs font-medium text-[#FAFAFA] hover:border-[#3F3F46] cursor-pointer">
                    <Upload className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />
                    <span>Choose Audio File</span>
                    <input
                      type="file"
                      accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.webm,.mp4,.wma,.amr,.3gp,.mkv,.mov,.avi"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.currentTarget.value = '';
                        if (file) {
                          setSelectedAudioFile(file);
                          void transcribeFileOrBlob(file, file.name);
                        }
                      }}
                    />
                  </label>
                </div>

                {selectedAudioFile && (
                  <div className="rounded-lg border border-[#27272A] bg-[#141418] px-3 py-2 text-xs flex items-center justify-between gap-2">
                    <span className="truncate text-[#D4D4D8]">
                      {selectedAudioFile.name}{' '}
                      <span className="text-[#71717A]">
                        ({(selectedAudioFile.size / (1024 * 1024)).toFixed(2)} MB)
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={transcribing}
                      onClick={() => void transcribeFileOrBlob(selectedAudioFile, selectedAudioFile.name)}
                      className="text-[#E5A93B] font-medium hover:underline shrink-0 cursor-pointer"
                    >
                      {transcribing ? 'Transcribing...' : 'Re-run'}
                    </button>
                  </div>
                )}

                {transcribeError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 text-xs text-red-100 space-y-2.5"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-red-300 shrink-0 mt-0.5" aria-hidden="true" />
                      <p className="leading-relaxed">{transcribeError}</p>
                    </div>
                    {isInIframe && typeof window !== 'undefined' && (
                      <div className="pl-6">
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#E5A93B]/50 bg-[#09090B] px-3 py-1.5 text-xs font-semibold text-[#E5A93B] hover:bg-[#18181B]"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Open Full Browser Tab</span>
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col rounded-xl border border-[#27272A] bg-[#09090B] p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <p className="text-sm font-semibold text-[#FAFAFA]">Transcript Output</p>
                <div className="flex items-center gap-2">
                  {transcript && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('chat');
                          void sendSearchChat(`Summarize or analyze this transcript:\n\n${transcript}`);
                        }}
                        className="rounded-md border border-[#27272A] bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-[#E5A93B] hover:border-[#E5A93B]/60 cursor-pointer"
                      >
                        Ask Search AI
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCopyTranscript()}
                        className="inline-flex items-center gap-1 rounded-md border border-[#27272A] bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-[#D4D4D8] hover:text-[#FAFAFA] cursor-pointer"
                      >
                        {copiedTranscript ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex-1 min-h-[190px] rounded-lg border border-[#27272A]/80 bg-[#111114] p-3.5 text-sm text-[#E4E4E7] leading-relaxed whitespace-pre-wrap overflow-y-auto">
                {transcribing
                  ? 'Transcribing audio with Gemini...'
                  : transcript || 'Your transcribed text will appear here once an audio file or recording is processed.'}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
