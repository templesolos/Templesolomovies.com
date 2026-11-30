import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Globe, MessageCircle, X } from 'lucide-react';
import { LANGUAGES, useLanguage, type AppLanguage } from '../contexts/LanguageContext';
import {
  FLOATING_BUBBLES_EVENT,
  FLOATING_BUBBLES_STORAGE_KEY,
  loadFloatingBubblesConfig,
  saveFloatingBubblesConfig,
  type FloatingBubblesConfig,
} from '../utils/floatingBubbles';

interface FloatingBubblesProps {
  onOpenChat: () => void;
  onSelectLanguage?: (lang: AppLanguage) => void;
}

export function FloatingBubbles({ onOpenChat, onSelectLanguage }: FloatingBubblesProps) {
  const { language, setLanguage, t } = useLanguage();
  const [config, setConfig] = useState<FloatingBubblesConfig>(() => loadFloatingBubblesConfig());
  const [translateOpen, setTranslateOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    const onCustomEvent = (e: Event) => {
      const detail = (e as CustomEvent<FloatingBubblesConfig>).detail;
      setConfig(detail || loadFloatingBubblesConfig());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === FLOATING_BUBBLES_STORAGE_KEY) {
        setConfig(loadFloatingBubblesConfig());
      }
    };
    window.addEventListener(FLOATING_BUBBLES_EVENT, onCustomEvent);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(FLOATING_BUBBLES_EVENT, onCustomEvent);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (!translateOpen) return;
    const onDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setTranslateOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTranslateOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [translateOpen]);

  if (!config.enabled) {
    return null;
  }

  const currentLang = LANGUAGES.find((l) => l.code === language) || LANGUAGES[0];

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = wrapperRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originLeft: rect.left,
      originTop: rect.top,
      moved: false,
    };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic pointers
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 6) {
      return;
    }
    state.moved = true;
    setIsDragging(true);
    setTranslateOpen(false);

    const el = wrapperRef.current;
    const width = el?.offsetWidth || 64;
    const height = el?.offsetHeight || 160;
    const maxLeft = Math.max(8, window.innerWidth - width - 8);
    const minTop = 64;
    const maxTop = Math.max(minTop, window.innerHeight - height - 88);

    const nextLeft = Math.max(8, Math.min(maxLeft, state.originLeft + dx));
    const nextTop = Math.max(minTop, Math.min(maxTop, state.originTop + dy));
    setDragPos({ x: nextLeft, y: nextTop });
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragStateRef.current = null;

    if (wrapperRef.current?.hasPointerCapture(e.pointerId)) {
      try {
        wrapperRef.current.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }

    if (state.moved && dragPos) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 80);
      const centerX = dragPos.x + (wrapperRef.current?.offsetWidth || 56) / 2;
      const nextEdge: 'left' | 'right' = centerX < window.innerWidth / 2 ? 'left' : 'right';
      const nextYPct = Math.max(
        0.12,
        Math.min(0.76, dragPos.y / Math.max(1, window.innerHeight))
      );
      const next: FloatingBubblesConfig = {
        ...config,
        edge: nextEdge,
        yPct: nextYPct,
      };
      setConfig(next);
      saveFloatingBubblesConfig(next);
    }

    setIsDragging(false);
    setDragPos(null);
  };

  const handleToggleCollapsed = () => {
    if (suppressClickRef.current) return;
    setTranslateOpen(false);
    const next: FloatingBubblesConfig = { ...config, collapsed: !config.collapsed };
    setConfig(next);
    saveFloatingBubblesConfig(next);
  };

  const stylePos: React.CSSProperties = dragPos
    ? {
        left: `${dragPos.x}px`,
        top: `${dragPos.y}px`,
      }
    : {
        top: `${Math.round(config.yPct * 100)}dvh`,
        ...(config.edge === 'left' ? { left: '8px' } : { right: '8px' }),
      };

  const isIdle = !isDragging && !translateOpen;

  return (
    <div
      ref={wrapperRef}
      style={stylePos}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      className={`fixed z-35 touch-none select-none transition-opacity duration-200 ${
        isIdle ? 'opacity-65 hover:opacity-100' : 'opacity-100'
      }`}
    >
      {config.collapsed ? (
        <button
          type="button"
          onClick={handleToggleCollapsed}
          aria-label="Expand chat and translate bubbles"
          title="Show Chat & Translate bubbles"
          className={`min-h-[48px] min-w-[48px] flex items-center justify-center border border-[#27272A] bg-[#111114]/95 text-[#E5A93B] shadow-xl backdrop-blur-md cursor-pointer ${
            config.edge === 'left' ? 'rounded-r-2xl rounded-l-lg' : 'rounded-l-2xl rounded-r-lg'
          }`}
        >
          {config.edge === 'left' ? (
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          ) : (
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      ) : (
        <div className="relative flex flex-col items-center gap-2">
          {/* Collapse Edge Tab */}
          <button
            type="button"
            onClick={handleToggleCollapsed}
            aria-label="Collapse floating bubbles"
            title="Minimize bubbles to edge"
            className="min-h-[48px] min-w-[48px] flex items-center justify-center rounded-full border border-[#27272A] bg-[#111114]/90 text-[#A1A1AA] hover:border-[#E5A93B] hover:text-[#FAFAFA] shadow-lg backdrop-blur-md cursor-pointer"
          >
            {config.edge === 'left' ? (
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            )}
          </button>

          {/* Chat Bubble (56x56px) */}
          <button
            type="button"
            onClick={() => {
              if (suppressClickRef.current) return;
              setTranslateOpen(false);
              onOpenChat();
            }}
            aria-label="Open Messages"
            title="Messages"
            className="h-14 w-14 flex items-center justify-center rounded-full border border-[#E5A93B]/60 bg-[#111114]/95 text-[#E5A93B] hover:bg-[#18181B] shadow-xl backdrop-blur-md cursor-pointer"
          >
            <MessageCircle className="h-6 w-6" aria-hidden="true" />
          </button>

          {/* Translate Bubble (56x56px) */}
          <button
            type="button"
            onClick={() => {
              if (suppressClickRef.current) return;
              setTranslateOpen((prev) => !prev);
            }}
            aria-expanded={translateOpen}
            aria-label={`${t('languageLabel')}: ${currentLang.nativeName}`}
            title={`Translate (${currentLang.shortLabel})`}
            className={`h-14 w-14 flex flex-col items-center justify-center rounded-full border shadow-xl backdrop-blur-md cursor-pointer transition-colors ${
              translateOpen
                ? 'border-[#E5A93B] bg-[#E5A93B] text-[#09090B]'
                : 'border-[#27272A] bg-[#111114]/95 text-[#FAFAFA] hover:border-[#E5A93B]'
            }`}
          >
            <Globe className="h-5 w-5" aria-hidden="true" />
            <span className="font-mono text-[10px] font-bold leading-none mt-0.5">
              {currentLang.shortLabel}
            </span>
          </button>

          {/* Compact Language Menu */}
          {translateOpen && (
            <div
              role="menu"
              aria-label={t('languageLabel')}
              className={`absolute bottom-0 w-48 max-w-[calc(100vw-6rem)] rounded-2xl border border-[#27272A] bg-[#111114] p-2 shadow-2xl z-40 space-y-1.5 ${
                config.edge === 'left' ? 'left-16' : 'right-16'
              }`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-[#27272A] px-2 pb-1.5">
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#A1A1AA]">
                  {t('languageLabel')}
                </span>
                <button
                  type="button"
                  onClick={() => setTranslateOpen(false)}
                  aria-label="Close language menu"
                  className="min-h-[48px] min-w-[48px] -my-2 -mr-2 inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#FAFAFA] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-1.5">
                {LANGUAGES.map((lang) => {
                  const selected = lang.code === language;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        if (onSelectLanguage) {
                          onSelectLanguage(lang.code);
                        } else {
                          setLanguage(lang.code);
                        }
                        setTranslateOpen(false);
                      }}
                      className={`min-h-[48px] w-full flex items-center justify-between gap-2 rounded-xl px-3 text-xs transition-colors cursor-pointer ${
                        selected
                          ? 'bg-[#18181B] text-[#E5A93B] font-semibold border border-[#E5A93B]/40'
                          : 'text-[#D4D4D8] hover:bg-[#18181B] hover:text-[#FAFAFA]'
                      }`}
                    >
                      <span className="truncate">{lang.nativeName}</span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#71717A] shrink-0">
                        {lang.shortLabel}
                        {selected && <Check className="h-3.5 w-3.5 text-[#E5A93B]" aria-hidden="true" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
