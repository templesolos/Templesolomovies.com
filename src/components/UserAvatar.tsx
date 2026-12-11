import { useEffect, useState } from 'react';

interface UserAvatarProps {
  name?: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<UserAvatarProps['size']>, string> = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-20 w-20 text-xl',
};

export function UserAvatar({
  name = 'Member',
  avatarUrl,
  size = 'md',
  className = '',
}: UserAvatarProps) {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  const initials = (name || 'M')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'M';

  const sizeCls = SIZE_CLASSES[size];

  if (avatarUrl && avatarUrl.trim().length > 0 && !imgError) {
    return (
      <img
        src={avatarUrl}
        alt={name}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        className={`${sizeCls} rounded-full object-cover border border-[#27272A] bg-[#18181B] shrink-0 ${className}`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      className={`${sizeCls} rounded-full flex items-center justify-center font-display font-bold border border-[#E5A93B]/50 bg-[#E5A93B]/15 text-[#E5A93B] shrink-0 ${className}`}
    >
      {initials}
    </div>
  );
}
