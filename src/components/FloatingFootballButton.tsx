import { useEffect, useRef, useState } from 'react';

interface FloatingFootballButtonProps {
  onOpenFootball: () => void;
}

interface StoredPos {
  xPct: number;
  yPx: number;
}

const STORAGE_KEY = 'tsm_floating_football_btn_v1';
const BTN_SIZE = 72;
const MARGIN_X = 12;
const MIN_TOP = 68;
const BOTTOM_CLEARANCE = 84;

function clampPosition(x: number, y: number, vw: number, vh: number) {
  const maxLeft = Math.max(MARGIN_X, vw - BTN_SIZE - MARGIN_X);
  const maxTop = Math.max(MIN_TOP, vh - BTN_SIZE - BOTTOM_CLEARANCE);
  return {
    x: Math.max(MARGIN_X, Math.min(maxLeft, x)),
    y: Math.max(MIN_TOP, Math.min(maxTop, y)),
  };
}

function loadInitialPosition(): { x: number; y: number } {
  if (typeof window === 'undefined') {
    return { x: 24, y: 158 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Default neatly stacked right below FloatingMenuButton (top 74 + height 72 + 12 gap)
  const fallback = clampPosition(vw - BTN_SIZE - 16, 158, vw, vh);
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredPos>;
    if (
      typeof parsed.xPct === 'number' &&
      Number.isFinite(parsed.xPct) &&
      typeof parsed.yPx === 'number' &&
      Number.isFinite(parsed.yPx)
    ) {
      return clampPosition(parsed.xPct * vw, parsed.yPx, vw, vh);
    }
  } catch {
    // Ignore storage read errors
  }
  return fallback;
}

function savePosition(x: number, y: number) {
  if (typeof window === 'undefined') return;
  try {
    const vw = Math.max(1, window.innerWidth);
    const payload: StoredPos = {
      xPct: x / vw,
      yPx: y,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function FloatingFootballButton({ onOpenFootball }: FloatingFootballButtonProps) {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => loadInitialPosition());
  const [isDragging, setIsDragging] = useState(false);

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const posRef = useRef(pos);
  posRef.current = pos;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const handleResize = () => {
      setPos((curr) => clampPosition(curr.x, curr.y, window.innerWidth, window.innerHeight));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = btnRef.current;
    if (!el) return;

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      moved: false,
    };

    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;

    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 6) {
      return;
    }

    state.moved = true;
    setIsDragging(true);

    const next = clampPosition(
      state.originX + dx,
      state.originY + dy,
      window.innerWidth,
      window.innerHeight
    );
    setPos(next);
  };

  const handlePointerFinish = (e: React.PointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;

    if (btnRef.current?.hasPointerCapture(e.pointerId)) {
      try {
        btnRef.current.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    if (state.moved) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 90);
      savePosition(posRef.current.x, posRef.current.y);
    }

    setIsDragging(false);
  };

  const handleClick = () => {
    if (suppressClickRef.current) return;
    onOpenFootball();
  };

  return (
    <button
      ref={btnRef}
      type="button"
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerFinish}
      onPointerCancel={handlePointerFinish}
      aria-label="Open Football Live (drag to move)"
      title="Football Live · Drag to move"
      style={{
        left: 0,
        top: 0,
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        willChange: isDragging ? 'transform' : 'auto',
      }}
      className={`fixed z-[45] h-[72px] w-[72px] flex flex-col items-center justify-center gap-0.5 rounded-2xl border border-[#E5A93B]/65 bg-[#0C0C12] text-[#F5C563] shadow-[0_12px_28px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.14)] touch-none select-none transition-colors duration-150 ${
        isDragging
          ? 'cursor-grabbing ring-2 ring-[#E5A93B]/55'
          : 'hover:border-[#F5C563] cursor-grab active:cursor-grabbing'
      }`}
    >
      <svg
        viewBox="0 0 24 24"
        className="h-6 w-6 stroke-current"
        fill="none"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="9.25" />
        <polygon points="12,7.6 15.6,10.2 14.2,14.5 9.8,14.5 8.4,10.2" fill="currentColor" fillOpacity="0.22" />
        <path d="M12 7.6V2.9M15.6 10.2l4.2-1.4M14.2 14.5l2.7 3.8M9.8 14.5l-2.7 3.8M8.4 10.2L4.2 8.8" />
      </svg>
      <span className="text-[9.5px] font-bold tracking-[0.09em] uppercase text-[#FAFAFA] leading-none">
        Football
      </span>
      <span className="absolute -right-1.5 -top-1.5 flex items-center gap-1 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[8.5px] font-black uppercase tracking-wider text-zinc-950 shadow-md leading-none">
        <span className="h-1.5 w-1.5 rounded-full bg-zinc-950" aria-hidden="true" />
        Live
      </span>
    </button>
  );
}
