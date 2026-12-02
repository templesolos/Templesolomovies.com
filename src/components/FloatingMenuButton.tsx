import { useEffect, useRef, useState } from 'react';
import { Menu } from 'lucide-react';

interface FloatingMenuButtonProps {
  menuNotificationCount?: number;
  onOpenMenu: () => void;
}

interface StoredPos {
  xPct: number;
  yPx: number;
}

const STORAGE_KEY = 'tsm_floating_menu_btn_v1';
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
    return { x: 24, y: 74 };
  }
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const fallback = clampPosition(vw - BTN_SIZE - 16, 74, vw, vh);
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

export function FloatingMenuButton({
  menuNotificationCount = 0,
  onOpenMenu,
}: FloatingMenuButtonProps) {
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
    onOpenMenu();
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
      aria-label="Open Menu (drag to move)"
      title="Open Menu · Drag to move"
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
      <Menu className="h-6.5 w-6.5 stroke-[2.2]" aria-hidden="true" />
      <span className="text-[10px] font-bold tracking-[0.12em] uppercase text-[#FAFAFA] leading-none">
        Menu
      </span>
      {menuNotificationCount > 0 && (
        <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[10px] font-bold text-white shadow-md">
          {menuNotificationCount > 99 ? '99+' : menuNotificationCount}
        </span>
      )}
    </button>
  );
}
