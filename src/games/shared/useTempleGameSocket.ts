import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getGameServerUrl } from '../../services/cloudinary';
import {
  FirestoreGameRelay,
  type TempleRelayNamespace,
} from './firestoreGameRelay';

export interface PublicRoomListing {
  code: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  options?: Record<string, unknown>;
}

export interface TempleCustomEventEmitter {
  on: (event: string, listener: (payload: never) => void) => void;
  off: (event: string, listener: (payload: never) => void) => void;
}

export function useDeadlineCountdown(deadlineMs: number | null): number {
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    deadlineMs ? Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)) : 0
  );

  useEffect(() => {
    if (!deadlineMs) {
      setSecondsLeft(0);
      return;
    }
    const update = () => {
      setSecondsLeft(Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000)));
    };
    update();
    const id = window.setInterval(update, 400);
    return () => window.clearInterval(id);
  }, [deadlineMs]);

  return secondsLeft;
}

export function useTempleGameSocket<TRoomSnapshot>({
  namespace,
  enabled,
  playerId,
  playerName,
  initialRoomCode,
  onCustomEvent,
}: {
  namespace: TempleRelayNamespace;
  enabled: boolean;
  playerId: string;
  playerName: string;
  initialRoomCode?: string;
  onCustomEvent?: (socket: Socket) => void;
}) {
  const socketRef = useRef<Socket | null>(null);
  const relayRef = useRef<FirestoreGameRelay | null>(null);
  const modeRef = useRef<'connecting' | 'socketio' | 'firestore'>('connecting');
  const pendingEmitsRef = useRef<Array<{ event: string; payload?: unknown }>>([]);
  const customListenersRef = useRef<Map<string, Set<(payload: unknown) => void>>>(new Map());
  const autoJoinedRef = useRef<string | null>(null);
  const onCustomEventRef = useRef(onCustomEvent);
  onCustomEventRef.current = onCustomEvent;

  const [connected, setConnected] = useState(false);
  const [searching, setSearching] = useState(false);
  const [room, setRoom] = useState<TRoomSnapshot | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomListing[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [activeTransport, setActiveTransport] = useState<'connecting' | 'socketio' | 'firestore'>(
    'connecting'
  );

  const showNotice = useCallback((msg: string | null) => {
    setNoticeMsg(msg);
  }, []);

  const dispatchCustomEvent = useCallback((event: string, payload: unknown) => {
    const listeners = customListenersRef.current.get(event);
    if (!listeners) return;
    for (const fn of Array.from(listeners)) {
      try {
        fn(payload);
      } catch {
        // Ignore listener errors
      }
    }
  }, []);

  // Stable socket-compatible event emitter so DrawGuessArena (and any custom listener) works seamlessly
  // whether backed by Socket.IO or Firestore Cloud Relay.
  const eventBridge = useMemo<TempleCustomEventEmitter>(
    () => ({
      on: (event: string, listener: (payload: never) => void) => {
        let set = customListenersRef.current.get(event);
        if (!set) {
          set = new Set();
          customListenersRef.current.set(event, set);
        }
        set.add(listener as (payload: unknown) => void);
        socketRef.current?.on(event, listener as (...args: unknown[]) => void);
      },
      off: (event: string, listener: (payload: never) => void) => {
        customListenersRef.current.get(event)?.delete(listener as (payload: unknown) => void);
        socketRef.current?.off(event, listener as (...args: unknown[]) => void);
      },
    }),
    []
  );

  useEffect(() => {
    if (!enabled) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      relayRef.current?.destroy();
      relayRef.current = null;
      pendingEmitsRef.current = [];
      modeRef.current = 'connecting';
      setActiveTransport('connecting');
      setConnected(false);
      return;
    }

    let disposed = false;
    let fallbackTimer: number | null = null;
    modeRef.current = 'connecting';
    setActiveTransport('connecting');

    const activateFirestoreRelay = () => {
      if (disposed || modeRef.current === 'firestore' || modeRef.current === 'socketio') return;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (socketRef.current) {
        socketRef.current.removeAllListeners();
        socketRef.current.disconnect();
        socketRef.current = null;
      }

      modeRef.current = 'firestore';
      setActiveTransport('firestore');

      const relay = new FirestoreGameRelay({
        namespace,
        playerId,
        playerName,
        callbacks: {
          onRoomSnapshot: (snapshot) => {
            if (disposed) return;
            setSearching(false);
            setErrorMsg(null);
            setRoom(snapshot as unknown as TRoomSnapshot);
            const notice = (snapshot as { notice?: string | null })?.notice;
            if (notice) setNoticeMsg(notice);
          },
          onError: (msg) => {
            if (disposed) return;
            setSearching(false);
            setErrorMsg(msg);
          },
          onSearching: (isSearching) => {
            if (disposed) return;
            setSearching(isSearching);
          },
          onCustomEvent: (ev, payload) => {
            if (disposed) return;
            dispatchCustomEvent(ev, payload);
          },
          onKicked: (msg) => {
            if (disposed) return;
            setRoom(null);
            setErrorMsg(msg);
          },
        },
      });
      relayRef.current = relay;
      setConnected(true);
      setErrorMsg(null);

      // Flush any emits queued while connecting
      const queued = pendingEmitsRef.current.splice(0);
      for (const item of queued) {
        void relay.handleEmit(item.event, item.payload);
      }

      if (initialRoomCode && autoJoinedRef.current !== initialRoomCode) {
        autoJoinedRef.current = initialRoomCode;
        void relay.handleEmit('room:join', {
          code: initialRoomCode.toUpperCase(),
          uid: playerId,
          playerName,
        });
      }
    };

    const base = getGameServerUrl();
    const targetUrl = base ? `${base}/${namespace}` : `/${namespace}`;
    const socket = io(targetUrl, {
      path: '/socket.io/',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: 2,
      reconnectionDelay: 600,
      timeout: 2000,
    });
    socketRef.current = socket;

    // Bind any existing custom listeners on the live socket
    for (const [ev, listeners] of customListenersRef.current.entries()) {
      for (const fn of listeners) {
        socket.on(ev, fn as (...args: unknown[]) => void);
      }
    }

    let connectFailures = 0;

    socket.on('connect', () => {
      if (disposed) return;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      modeRef.current = 'socketio';
      setActiveTransport('socketio');
      setConnected(true);
      setErrorMsg(null);
      socket.emit('rooms:get_public');

      const queued = pendingEmitsRef.current.splice(0);
      for (const item of queued) {
        socket.emit(item.event, item.payload);
      }

      if (initialRoomCode && autoJoinedRef.current !== initialRoomCode) {
        autoJoinedRef.current = initialRoomCode;
        socket.emit('room:join', {
          code: initialRoomCode.toUpperCase(),
          uid: playerId,
          playerName,
        });
      }
    });

    socket.on('connect_error', () => {
      if (disposed) return;
      connectFailures += 1;
      // On serverless/static hosts like Vercel, /socket.io/ fails immediately -> engage Firestore relay cleanly
      if (modeRef.current !== 'socketio' && connectFailures >= 1) {
        activateFirestoreRelay();
      }
    });

    socket.on('disconnect', () => {
      if (disposed) return;
      if (modeRef.current === 'socketio') {
        setConnected(false);
      }
    });

    socket.on('rooms:public_list', (list: PublicRoomListing[]) => {
      if (Array.isArray(list)) setPublicRooms(list);
    });

    socket.on('matchmaking:searching', () => {
      setSearching(true);
      setErrorMsg(null);
    });

    socket.on('matchmaking:cancelled', () => {
      setSearching(false);
    });

    socket.on('room:state', (snapshot: TRoomSnapshot & { notice?: string | null }) => {
      setSearching(false);
      setErrorMsg(null);
      setRoom(snapshot);
      if (snapshot?.notice) setNoticeMsg(snapshot.notice);
    });

    socket.on('room:error', (payload: { message?: string }) => {
      setSearching(false);
      setErrorMsg(payload?.message || 'Room error.');
    });

    socket.on('game:error', (payload: { message?: string }) => {
      setErrorMsg(payload?.message || 'Move rejected.');
    });

    socket.on('room:kicked', (payload: { message?: string }) => {
      setRoom(null);
      setErrorMsg(payload?.message || 'Removed from room.');
    });

    onCustomEventRef.current?.(socket);

    // Safety timer: never stay stuck on "Connecting..." if Socket.IO stalls
    fallbackTimer = window.setTimeout(() => {
      if (!disposed && modeRef.current === 'connecting') {
        activateFirestoreRelay();
      }
    }, 1500);

    return () => {
      disposed = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
      socket.removeAllListeners();
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      relayRef.current?.destroy();
      relayRef.current = null;
      modeRef.current = 'connecting';
      setActiveTransport('connecting');
      setConnected(false);
    };
  }, [dispatchCustomEvent, enabled, initialRoomCode, namespace, playerId, playerName]);

  const emit = useCallback((event: string, payload?: unknown) => {
    setErrorMsg(null);
    if (modeRef.current === 'firestore' && relayRef.current) {
      void relayRef.current.handleEmit(event, payload);
      return;
    }
    if (modeRef.current === 'socketio' && socketRef.current?.connected) {
      socketRef.current.emit(event, payload);
      return;
    }
    // Queue event until Socket.IO connects or Firestore relay takes over
    pendingEmitsRef.current.push({ event, payload });
  }, []);

  const leaveRoom = useCallback(() => {
    if (modeRef.current === 'firestore' && relayRef.current) {
      void relayRef.current.handleEmit('room:leave');
    } else if (socketRef.current?.connected) {
      socketRef.current.emit('room:leave');
    }
    pendingEmitsRef.current = [];
    setRoom(null);
    setSearching(false);
    setNoticeMsg(null);
    setErrorMsg(null);
  }, []);

  return {
    socket: eventBridge,
    connected,
    transportMode: activeTransport,
    searching,
    room,
    setRoom,
    publicRooms,
    errorMsg,
    setErrorMsg,
    noticeMsg,
    showNotice,
    emit,
    leaveRoom,
  };
}
