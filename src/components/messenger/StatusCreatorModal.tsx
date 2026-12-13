import { useRef, useState } from 'react';
import { ImagePlus, Loader2, Palette, Send, Video, X } from 'lucide-react';
import {
  createUserStatus,
  STATUS_BG_PRESETS,
  uploadMessengerMedia,
} from '../../services/messengerService';
import type { StatusType, UserStatus } from '../../types/cinema';

interface StatusCreatorModalProps {
  isOpen: boolean;
  user: { uid: string; displayName: string; avatarUrl?: string };
  acceptedFriendUids: string[];
  onClose: () => void;
  onCreated: (status: UserStatus) => void;
  onNotify: (msg: string) => void;
}

export function StatusCreatorModal({
  isOpen,
  user,
  acceptedFriendUids,
  onClose,
  onCreated,
  onNotify,
}: StatusCreatorModalProps) {
  const [mode, setMode] = useState<'text' | 'media'>('text');
  const [text, setText] = useState('');
  const [selectedPresetIdx, setSelectedPresetIdx] = useState(0);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'image' | 'video'>('image');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const activePreset = STATUS_BG_PRESETS[selectedPresetIdx] || STATUS_BG_PRESETS[0];

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    const isVid = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    if (file.size > 25 * 1024 * 1024) {
      setError('Status media must be 25 MB or smaller.');
      return;
    }
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setMediaFile(file);
    setMediaType(isVid ? 'video' : 'image');
    setMediaPreviewUrl(URL.createObjectURL(file));
    setMode('media');
  };

  const handleResetAndClose = () => {
    if (mediaPreviewUrl) URL.revokeObjectURL(mediaPreviewUrl);
    setMediaFile(null);
    setMediaPreviewUrl(null);
    setText('');
    setError(null);
    setUploadPct(null);
    onClose();
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);

    if (mode === 'text' && !text.trim()) {
      setError('Type something to share on your status.');
      return;
    }
    if (mode === 'media' && !mediaFile) {
      setError('Choose a photo or short video first.');
      return;
    }

    setSubmitting(true);
    try {
      let statusType: StatusType = 'text';
      let mediaUrl = '';
      let storagePath = '';

      if (mode === 'media' && mediaFile) {
        setUploadPct(0);
        const uploaded = await uploadMessengerMedia({
          folder: 'statuses',
          ownerUid: user.uid,
          file: mediaFile,
          onProgress: (pct) => setUploadPct(pct),
        });
        statusType = uploaded.mediaType;
        mediaUrl = uploaded.url;
        storagePath = uploaded.storagePath;
      }

      const created = await createUserStatus({
        user,
        type: statusType,
        mediaUrl,
        storagePath,
        text: text.trim(),
        bgColor: activePreset.value,
        acceptedFriendUids,
      });

      onNotify('Status shared with friends for 24 hours!');
      onCreated(created);
      handleResetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish status.');
    } finally {
      setSubmitting(false);
      setUploadPct(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Create Status"
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/90 p-3 sm:p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#0B0B10] shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        <div className="flex items-center justify-between border-b border-[#27272A] px-4 py-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#FAFAFA]">Add to Status</h2>
            <p className="text-[11px] text-[#A1A1AA]">
              Visible to accepted friends for 24 hours
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            aria-label="Close"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handlePublish(e)} className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'text'
                  ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#F5C563]'
                  : 'border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <Palette className="h-4 w-4" />
              <span>Text Status</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'media'
                  ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#F5C563]'
                  : 'border-[#27272A] bg-[#09090B] text-[#A1A1AA] hover:text-[#FAFAFA]'
              }`}
            >
              <ImagePlus className="h-4 w-4" />
              <span>Photo / Video</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          {mode === 'text' ? (
            <div className="space-y-3">
              <div
                style={{ background: activePreset.gradient }}
                className="relative flex min-h-[240px] items-center justify-center rounded-2xl p-6 shadow-inner"
              >
                <textarea
                  rows={4}
                  maxLength={500}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Share a quick thought, movie quote, or update..."
                  className="w-full resize-none bg-transparent text-center font-display text-xl font-bold text-white placeholder:text-white/60 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[#A1A1AA]">Background</span>
                <div className="flex items-center gap-2">
                  {STATUS_BG_PRESETS.map((preset, idx) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSelectedPresetIdx(idx)}
                      aria-label={preset.label}
                      style={{ background: preset.gradient }}
                      className={`h-8 w-8 rounded-full transition-transform cursor-pointer ${
                        idx === selectedPresetIdx
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-[#111114] scale-110'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {mediaPreviewUrl ? (
                <div className="relative aspect-[9/14] max-h-[320px] w-full overflow-hidden rounded-2xl border border-[#27272A] bg-black flex items-center justify-center">
                  {mediaType === 'video' ? (
                    <video
                      src={mediaPreviewUrl}
                      controls
                      playsInline
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <img
                      src={mediaPreviewUrl}
                      alt="Status preview"
                      className="h-full w-full object-contain"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="absolute right-2.5 top-2.5 rounded-full bg-black/75 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-black cursor-pointer"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-[220px] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[#3F3F46] bg-[#09090B] p-6 text-center hover:border-[#E6A93C] cursor-pointer"
                >
                  <div className="flex items-center gap-2 text-[#E6A93C]">
                    <ImagePlus className="h-6 w-6" />
                    <Video className="h-6 w-6" />
                  </div>
                  <p className="text-xs font-semibold text-[#FAFAFA]">
                    Tap to choose a photo or short video
                  </p>
                  <p className="text-[11px] text-[#71717A]">JPG, PNG, MP4 or WEBM up to 25 MB</p>
                </button>
              )}

              <input
                type="text"
                maxLength={250}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Add a caption (optional)..."
                className="w-full rounded-xl border border-[#27272A] bg-[#09090B] px-3.5 py-2.5 text-xs text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E6A93C] focus:outline-none"
              />
            </div>
          )}

          {uploadPct !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#A1A1AA]">
                <span>Uploading status media...</span>
                <span className="font-mono">{uploadPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#27272A]">
                <div
                  className="h-full bg-[#E6A93C] transition-all"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}

          {error && (
            <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[46px] w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#E6A93C] to-[#F5C563] px-4 py-2.5 text-sm font-bold text-[#050507] hover:brightness-105 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Sharing Status...</span>
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                <span>Share Status</span>
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
