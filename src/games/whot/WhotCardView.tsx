import type { WhotCallableShape, WhotCard, WhotShape } from './types';

export function WhotShapeGlyph({
  shape,
  className = 'w-7 h-7',
}: {
  shape: WhotShape;
  className?: string;
}) {
  switch (shape) {
    case 'circle':
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
          <circle cx="32" cy="32" r="24" fill="currentColor" />
        </svg>
      );
    case 'triangle':
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
          <polygon points="32,7 58,54 6,54" fill="currentColor" strokeLinejoin="round" />
        </svg>
      );
    case 'cross':
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
          <path
            d="M23 7h18v16h16v18H41v16H23V41H7V23h16V7z"
            fill="currentColor"
          />
        </svg>
      );
    case 'square':
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
          <rect x="9" y="9" width="46" height="46" rx="4" fill="currentColor" />
        </svg>
      );
    case 'star':
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
          <polygon
            points="32,5 39.8,22.2 58.5,24.2 44.5,36.8 48.3,55.4 32,45.8 15.7,55.4 19.5,36.8 5.5,24.2 24.2,22.2"
            fill="currentColor"
          />
        </svg>
      );
    case 'whot':
    default:
      return (
        <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
          <circle cx="32" cy="32" r="25" fill="none" stroke="currentColor" strokeWidth="4" />
          <text
            x="32"
            y="41"
            textAnchor="middle"
            fontSize="26"
            fontWeight="900"
            fontFamily="Georgia, serif"
            fill="currentColor"
          >
            W
          </text>
        </svg>
      );
  }
}

export function WhotCardBack({
  size = 'md',
  className = '',
}: {
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const dims =
    size === 'xs'
      ? 'w-7 h-10 rounded-md'
      : size === 'sm'
        ? 'w-11 h-16 rounded-lg'
        : size === 'lg'
          ? 'w-24 h-36 rounded-xl'
          : 'w-20 h-28 rounded-xl';

  return (
    <div
      className={`${dims} relative overflow-hidden border border-[#E6A93C]/70 bg-[linear-gradient(155deg,#5C1623_0%,#390B14_62%,#22050A_100%)] shadow-[0_12px_26px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(245,197,99,0.28)] select-none flex items-center justify-center ${className}`}
    >
      <div className="absolute inset-1 rounded-lg border border-[#F5C563]/45 bg-[radial-gradient(circle_at_center,_rgba(245,197,99,0.24)_0%,_rgba(32,6,11,0.92)_100%)]" />
      <span
        className={`relative font-display font-extrabold tracking-tight text-[#F5C563] drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)] -rotate-12 ${
          size === 'xs' ? 'text-[8px]' : size === 'sm' ? 'text-[10px]' : 'text-sm'
        }`}
      >
        WHOT
      </span>
    </div>
  );
}

export function WhotCardFace({
  card,
  size = 'md',
  playable = false,
  disabled = false,
  onClick,
  className = '',
}: {
  card: WhotCard;
  size?: 'sm' | 'md' | 'lg';
  playable?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const dims =
    size === 'sm'
      ? 'w-14 h-20 rounded-lg p-1.5'
      : size === 'lg'
        ? 'w-24 h-36 sm:w-28 sm:h-40 rounded-2xl p-2.5'
        : 'w-[74px] h-[108px] sm:w-[86px] sm:h-[124px] rounded-xl p-2';

  const centerGlyphSize =
    size === 'sm' ? 'w-6 h-6' : size === 'lg' ? 'w-11 h-11' : 'w-8 h-8 sm:w-9 sm:h-9';
  const cornerGlyphSize = size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3';
  const cornerNumSize =
    size === 'sm' ? 'text-[11px]' : size === 'lg' ? 'text-base' : 'text-xs sm:text-sm';

  const isWhot = card.shape === 'whot';
  const inkColor = isWhot ? 'text-[#B45309]' : 'text-[#7F1D1D]';

  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      {...(onClick
        ? {
            type: 'button' as const,
            onClick,
            disabled,
          }
        : {})}
      className={`${dims} relative flex flex-col justify-between border-2 bg-[linear-gradient(155deg,#FFFDF7_0%,#F6EFE0_65%,#ECE1CA_100%)] shadow-[0_14px_30px_rgba(0,0,0,0.48),inset_0_1px_0_rgba(255,255,255,0.9)] select-none transition-all duration-200 ${
        playable
          ? 'border-[#E6A93C] ring-2 ring-[#F5C563]/55 hover:-translate-y-2.5 hover:shadow-[0_20px_36px_rgba(230,169,60,0.3)] cursor-pointer'
          : disabled && onClick
            ? 'border-[#D6CFC2] opacity-55 cursor-not-allowed'
            : 'border-[#E5DEC9]'
      } ${className}`}
    >
      {/* Top-Left Index */}
      <div className={`flex flex-col items-center leading-none self-start ${inkColor}`}>
        <span className={`font-mono font-extrabold tabular-nums ${cornerNumSize}`}>
          {card.number}
        </span>
        <WhotShapeGlyph shape={card.shape} className={`${cornerGlyphSize} mt-0.5`} />
      </div>

      {/* Center Emblem */}
      <div className={`flex flex-col items-center justify-center ${inkColor}`}>
        <WhotShapeGlyph shape={card.shape} className={centerGlyphSize} />
        {isWhot && (
          <span className="mt-0.5 font-display text-[9px] sm:text-[10px] font-black tracking-widest uppercase">
            WHOT
          </span>
        )}
      </div>

      {/* Bottom-Right Mirrored Index */}
      <div className={`flex flex-col items-center leading-none self-end rotate-180 ${inkColor}`}>
        <span className={`font-mono font-extrabold tabular-nums ${cornerNumSize}`}>
          {card.number}
        </span>
        <WhotShapeGlyph shape={card.shape} className={`${cornerGlyphSize} mt-0.5`} />
      </div>
    </Tag>
  );
}

export function WhotShapeBadge({
  shape,
  label,
}: {
  shape: WhotCallableShape;
  label?: string;
}) {
  return (
    <span className="studio-glass inline-flex items-center gap-1.5 rounded-xl border-[#E6A93C]/50 px-2.5 py-1 text-xs font-semibold text-[#F5C563]">
      <WhotShapeGlyph shape={shape} className="w-3.5 h-3.5" />
      <span>{label || shape.toUpperCase()}</span>
    </span>
  );
}
