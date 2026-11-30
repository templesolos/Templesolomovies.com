import { useEffect, useRef, useState } from 'react';
import { searchMembersExactFirst } from '../../services/socialService';
import type { MemberProfile } from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';

interface MentionInputProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
  ariaLabel?: string;
  placement?: 'top' | 'bottom';
}

export function MentionInput({
  id,
  value,
  onChange,
  onKeyDown,
  placeholder,
  disabled,
  maxLength = 1000,
  className = '',
  ariaLabel,
  placement = 'top',
}: MentionInputProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionStart, setMentionStart] = useState<number>(-1);
  const [suggestions, setSuggestions] = useState<MemberProfile[]>([]);

  useEffect(() => {
    if (mentionQuery === null) {
      setSuggestions([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      void searchMembersExactFirst(mentionQuery, 5)
        .then((res) => {
          if (active) setSuggestions(res);
        })
        .catch(() => {
          if (active) setSuggestions([]);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [mentionQuery]);

  const inspectCursor = (nextVal: string, cursorPos: number | null) => {
    const pos = cursorPos ?? nextVal.length;
    const prefix = nextVal.slice(0, pos);
    const match = prefix.match(/(?:^|\s)@([a-zA-Z0-9_.]{0,20})$/);
    if (match) {
      const atIdx = prefix.lastIndexOf('@');
      setMentionStart(atIdx);
      setMentionQuery(match[1].toLowerCase());
    } else {
      setMentionStart(-1);
      setMentionQuery(null);
    }
  };

  const applySuggestion = (member: MemberProfile) => {
    if (mentionStart < 0) return;
    const cursorPos = inputRef.current?.selectionStart ?? value.length;
    const before = value.slice(0, mentionStart);
    const after = value.slice(cursorPos);
    const inserted = `@${member.username} `;
    const next = `${before}${inserted}${after}`.slice(0, maxLength);
    onChange(next);
    setMentionQuery(null);
    setMentionStart(-1);
    setSuggestions([]);
    window.requestAnimationFrame(() => {
      if (inputRef.current) {
        const nextCursor = before.length + inserted.length;
        inputRef.current.focus();
        inputRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  return (
    <div className="relative flex-1 min-w-0">
      {mentionQuery !== null && suggestions.length > 0 && (
        <div
          className={`absolute left-0 right-0 z-30 rounded-xl border border-[#27272A] bg-[#111114] shadow-2xl overflow-hidden ${
            placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
          }`}
        >
          {suggestions.map((m) => (
            <button
              key={m.uid}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                applySuggestion(m);
              }}
              onClick={() => applySuggestion(m)}
              className="flex w-full items-center gap-3 px-3 min-h-[48px] text-left hover:bg-[#18181B] border-b border-[#27272A]/60 last:border-b-0 cursor-pointer"
            >
              <UserAvatar name={m.displayName} avatarUrl={m.avatarUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#FAFAFA] truncate">{m.displayName}</p>
                <p className="text-[11px] text-[#E5A93B] truncate">@{m.username}</p>
              </div>
            </button>
          ))}
        </div>
      )}
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          inspectCursor(e.target.value, e.target.selectionStart);
        }}
        onClick={(e) => {
          const el = e.currentTarget;
          inspectCursor(el.value, el.selectionStart);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && mentionQuery !== null) {
            e.stopPropagation();
            setMentionQuery(null);
            return;
          }
          onKeyDown?.(e);
        }}
        className={className}
      />
    </div>
  );
}
