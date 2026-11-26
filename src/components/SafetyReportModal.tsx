import { useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import { submitSafetyReport } from '../services/socialService';

interface SafetyReportModalProps {
  isOpen: boolean;
  reporterUid: string;
  targetType: 'reel' | 'user' | 'comment' | 'message';
  targetId: string;
  targetAuthorUid: string;
  targetLabel?: string;
  onClose: () => void;
  onSubmitted?: (msg: string) => void;
}

const REPORT_REASONS = [
  'Spam or misleading content',
  'Harassment or abusive behavior',
  'Inappropriate or explicit content',
  'Copyright or impersonation',
  'Other safety concern',
];

export function SafetyReportModal({
  isOpen,
  reporterUid,
  targetType,
  targetId,
  targetAuthorUid,
  targetLabel,
  onClose,
  onSubmitted,
}: SafetyReportModalProps) {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await submitSafetyReport({
        reporterUid,
        targetType,
        targetId,
        targetAuthorUid,
        reason,
        details,
      });
      setDone(true);
      onSubmitted?.('Report submitted. Thank you for keeping Temple Cinema safe.');
      window.setTimeout(() => {
        setDone(false);
        setDetails('');
        onClose();
      }, 900);
    } catch (err) {
      let friendly = 'Could not submit report. Please try again.';
      if (err instanceof Error && err.message) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          friendly = parsed.error || err.message;
        } catch {
          friendly = err.message;
        }
      }
      setError(friendly);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Report content"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#27272A] bg-[#111114] p-5 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-[#27272A] pb-3 mb-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#FAFAFA]">
            <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <span>Report {targetLabel || targetType}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report dialog"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {done ? (
          <div className="py-6 text-center space-y-2">
            <CheckCircle2 className="h-9 w-9 text-emerald-400 mx-auto" />
            <p className="text-sm font-semibold text-[#FAFAFA]">Report submitted</p>
            <p className="text-xs text-[#A1A1AA]">Thank you for helping protect the community.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-[#A1A1AA]">Reason</p>
              <div className="space-y-1.5">
                {REPORT_REASONS.map((r) => (
                  <label
                    key={r}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs cursor-pointer transition-colors ${
                      reason === r
                        ? 'border-[#E5A93B] bg-[#E5A93B]/10 text-[#FAFAFA]'
                        : 'border-[#27272A] bg-[#09090B] text-[#D4D4D8] hover:border-[#3F3F46]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      checked={reason === r}
                      onChange={() => setReason(r)}
                      className="accent-[#E5A93B]"
                    />
                    <span>{r}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="report-details" className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Additional details (optional)
              </label>
              <textarea
                id="report-details"
                rows={3}
                maxLength={500}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Share extra context..."
                className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
              />
            </div>

            {error && (
              <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-[#27272A] bg-[#09090B] px-4 py-2 text-xs font-semibold text-[#D4D4D8] hover:text-[#FAFAFA] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Submitting...' : 'Submit Report'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
