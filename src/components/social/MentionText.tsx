import { Fragment } from 'react';
import { normalizeUsername, validateUsername } from '../../utils/username';

interface MentionTextProps {
  text: string;
  onSelectMention?: (username: string) => void;
  className?: string;
}

const MENTION_SPLIT_RE = /(@[a-zA-Z0-9_.]{3,20})/g;

export function MentionText({ text, onSelectMention, className = '' }: MentionTextProps) {
  if (!text) return null;
  const parts = text.split(MENTION_SPLIT_RE);

  return (
    <span className={className}>
      {parts.map((part, idx) => {
        if (part.startsWith('@') && part.length >= 4) {
          const check = validateUsername(part);
          if (check.valid) {
            const handle = normalizeUsername(part);
            return (
              <button
                key={`${idx}_${handle}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (onSelectMention) {
                    onSelectMention(handle);
                  } else if (typeof window !== 'undefined') {
                    window.history.pushState({}, '', `/@${handle}`);
                    window.dispatchEvent(new PopStateEvent('popstate'));
                  }
                }}
                className="inline font-semibold text-[#E5A93B] hover:underline cursor-pointer"
              >
                @{handle}
              </button>
            );
          }
        }
        return <Fragment key={idx}>{part}</Fragment>;
      })}
    </span>
  );
}
