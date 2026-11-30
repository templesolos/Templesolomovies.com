import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import {
  checkUsernameAvailability,
  claimOrUpdateUsernameTransaction,
} from '../../services/socialService';
import { validateUsername } from '../../utils/username';

interface UsernameConfirmModalProps {
  isOpen: boolean;
  uid: string;
  displayName: string;
  avatarUrl?: string;
  initialUsername: string;
  onConfirmed: (nextUsername: string) => void;
  onClose?: () => void;
}

export function UsernameConfirmModal({
  isOpen,
  uid,
  displayName,
  avatarUrl,
  initialUsername,
  onConfirmed,
  onClose,
}: UsernameConfirmModalProps) {
  const [username, setUsername] = useState(initialUsername);
  const [checking, setChecking] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [statusError, setStatusError] = useState('');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setUsername(initialUsername);
      setStatusError('');
      setAvailable(null);
    }
  }, [isOpen, initialUsername]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = username.trim();
    if (!trimmed) {
      setAvailable(null);
      setStatusError('');
      setSuggestions([]);
      return;
    }
    const localCheck = validateUsername(trimmed);
    if (!localCheck.valid) {
      setAvailable(false);
      setStatusError(localCheck.error || 'Invalid username.');
      setChecking(false);
      return;
    }

    let active = true;
    setChecking(true);
    const timer = window.setTimeout(() => {
      void checkUsernameAvailability({
        username: localCheck.normalized,
        displayName,
        currentUid: uid,
      }).then((res) => {
        if (!active) return;
        setChecking(false);
        setAvailable(res.available);
        setStatusError(res.error || '');
        setSuggestions(res.suggestions);
      });
    }, 400);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, username, displayName, uid]);

  if (!isOpen) return null;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const local = validateUsername(username);
    if (!local.valid) {
      setStatusError(local.error || 'Please choose a valid username.');
      return;
    }
    setSaving(true);
    setStatusError('');
    try {
      const updated = await claimOrUpdateUsernameTransaction({
        uid,
        displayName,
        avatarUrl,
        rawUsername: local.normalized,
      });
      onConfirmed(updated.username);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not save username.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="username-confirm-title"
    >
      <form
        onSubmit={handleConfirm}
        className="w-full max-w-md rounded-2xl border border-[#27272A] bg-[#111114] p-6 shadow-2xl space-y-4"
      >
        <div>
          <h2 id="username-confirm-title" className="font-display text-lg font-bold text-[#FAFAFA]">
            Confirm your @username
          </h2>
          <p className="mt-1 text-xs text-[#A1A1AA]">
            We reserved a handle for your account. Confirm it now or choose a custom one for your public Temple Cinema link.
          </p>
        </div>

        <div>
          <label htmlFor="confirm-username-input" className="block text-xs font-medium text-[#D4D4D8] mb-1.5">
            Username
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#71717A]">
              @
            </span>
            <input
              id="confirm-username-input"
              type="text"
              value={username}
              maxLength={20}
              onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))}
              placeholder="your_username"
              className="w-full min-h-[48px] rounded-xl border border-[#27272A] bg-[#09090B] py-2.5 pl-8 pr-10 text-sm text-[#FAFAFA] focus:border-[#E5A93B] focus:outline-none"
            />
            {checking && (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-[#A1A1AA]" />
            )}
          </div>

          {!checking && available === true && (
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Available</span>
            </p>
          )}
          {!checking && available === false && (
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-red-400">
              <XCircle className="h-3.5 w-3.5" />
              <span>{statusError || 'Taken'}</span>
            </p>
          )}

          {suggestions.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setUsername(s)}
                  className="min-h-[36px] rounded-lg border border-[#27272A] bg-[#18181B] px-2.5 py-1 text-xs text-[#E5A93B] hover:bg-[#27272A] cursor-pointer"
                >
                  @{s}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 pt-1">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="min-h-[48px] flex-1 rounded-xl border border-[#27272A] bg-[#18181B] px-4 text-xs font-semibold text-[#D4D4D8] hover:bg-[#27272A] cursor-pointer"
            >
              Later
            </button>
          )}
          <button
            type="submit"
            disabled={saving || checking || available === false}
            className="min-h-[48px] flex-1 rounded-xl bg-[#E5A93B] px-4 text-xs font-semibold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : 'Confirm Username'}
          </button>
        </div>
      </form>
    </div>
  );
}
