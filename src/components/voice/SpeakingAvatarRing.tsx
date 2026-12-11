import type { ReactNode } from 'react';
import { MicOff } from 'lucide-react';

interface SpeakingAvatarRingProps {
  speaking?: boolean;
  muted?: boolean;
  locallyMuted?: boolean;
  accentColor?: string;
  size?: 'xs' | 'sm' | 'md';
  children: ReactNode;
  className?: string;
}

/**
 * Animated speaking indicator ring wrapped around any player avatar, color dot, or crest.
 * Only animates while the participant is actively transmitting speech audio.
 */
export function SpeakingAvatarRing({
  speaking = false,
  muted = false,
  locallyMuted = false,
  accentColor = '#E6A93C',
  size = 'sm',
  children,
  className = '',
}: SpeakingAvatarRingProps) {
  const showMutedBadge = muted || locallyMuted;
  const badgeDims =
    size === 'xs'
      ? 'h-3.5 w-3.5 -bottom-1 -right-1'
      : size === 'md'
        ? 'h-4.5 w-4.5 -bottom-1 -right-1'
        : 'h-4 w-4 -bottom-1 -right-1';

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`}>
      {speaking && (
        <span
          aria-hidden="true"
          style={{
            borderColor: accentColor,
            boxShadow: `0 0 12px ${accentColor}88`,
          }}
          className="pointer-events-none absolute -inset-1 rounded-full border-2 animate-pulse"
        />
      )}

      <span
        style={
          speaking
            ? {
                boxShadow: `0 0 0 2px ${accentColor}`,
              }
            : undefined
        }
        className="relative inline-flex items-center justify-center rounded-full transition-shadow duration-150"
      >
        {children}
      </span>

      {showMutedBadge && (
        <span
          title={locallyMuted ? 'Muted for you' : 'Mic muted'}
          className={`absolute ${badgeDims} inline-flex items-center justify-center rounded-full border border-[#050507] bg-[#18181B] text-rose-400 shadow`}
        >
          <MicOff className="h-2.5 w-2.5" aria-hidden="true" />
        </span>
      )}
    </span>
  );
}
