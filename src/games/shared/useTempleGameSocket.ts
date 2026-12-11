import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { getGameServerUrl } from '../../services/cloudinary';

export interface PublicRoomListing {
  code: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  options?: Record<string, unknown>;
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
  namespace: 'ayo' | 'draughts' | 'dominoes' | 'pool' | 'mafia' | 'drawguess';
  enabled: boolean;
  playerId: string;
  playerName: string;
  initialRoomCode?: string;
  onCustomEvent?: (socket: Socket) => void;
}) {
  const socketRef = useRef<Socket | null>(null);
  const autoJoinedRef = useRef<string | null>(null);
  const onCustomEventRef = useRef(onCustomEvent);
  onCustomEventRef.current = onCustomEvent;

  const [connected, setConnected] = useState(false);
  const [searching, setSearching] = useState(false);
  const [room, setRoom] = useState<TRoomSnapshot | null>(null);
  const [publicRooms, setPublicRooms] = useState<PublicRoomListing[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const showNotice = useCallback((msg: string | null) => {
    setNoticeMsg(msg);
  }, []);

  useEffect(() => {
    if (!enabled) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setConnected(false);
      return;
    }

    const base = getGameServerUrl();
    const targetUrl = base ? `${base}/${namespace}` : `/${namespace}`;
    const socket = io(targetUrl, {
      path: '/socket.io/',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 800,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      setErrorMsg(null);
      socket.emit('rooms:get_public');
      if (initialRoomCode && autoJoinedRef.current !== initialRoomCode) {
        autoJoinedRef.current = initialRoomCode;
        socket.emit('room:join', {
          code: initialRoomCode.toUpperCase(),
          uid: playerId,
          playerName,
        });
      }
    });

    socket.on('disconnect', () => {
      setConnected(false);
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

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
      setConnected(false);
    };
  }, [enabled, initialRoomCode, namespace, playerId, playerName]);

  const emit = useCallback((event: string, payload?: unknown) => {
    setErrorMsg(null);
    socketRef.current?.emit(event, payload);
  }, []);

  const leaveRoom = useCallback(() => {
    socketRef.current?.emit('room:leave');
    setRoom(null);
    setSearching(false);
    setNoticeMsg(null);
    setErrorMsg(null);
  }, []);

  return {
    socket: socketRef.current,
    connected,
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
