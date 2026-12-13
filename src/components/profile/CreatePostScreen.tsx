import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Globe,
  ImagePlus,
  Loader2,
  Lock,
  Smile,
  Sparkles,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  createProfilePost,
  updateProfilePost,
  uploadPostMedia,
} from '../../services/profileService';
import type { PostAudience, PostMediaType, ProfilePost } from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';

interface FriendOption {
  uid: string;
  name: string;
  avatar: string;
}

interface CreatePostScreenProps {
  isOpen: boolean;
  author: { uid: string; name: string; avatar: string };
  friendOptions: FriendOption[];
  editingPost?: ProfilePost | null;
  initialMode?: 'text' | 'photo' | 'life_event';
  onClose: () => void;
  onPublished: (postId?: string) => void;
  onNotify: (msg: string) => void;
}

const AUDIENCE_META: Array<{
  id: PostAudience;
  label: string;
  desc: string;
  icon: typeof Globe;
}> = [
  { id: 'public', label: 'Public', desc: 'Anyone on or off Temple Cinema', icon: Globe },
  { id: 'friends', label: 'Friends', desc: 'Your accepted friends only', icon: Users },
  { id: 'only_me', label: 'Only me', desc: 'Only visible to you', icon: Lock },
];

const FEELING_OPTIONS = [
  '😊 Happy',
  '🍿 Watching a movie',
  '🎬 Inspired',
  '❤️ Loved',
  '🔥 Hyped',
  '🎉 Celebrating',
  '😂 Entertained',
  '😌 Relaxed',
  '✨ Life event',
];

export function CreatePostScreen({
  isOpen,
  author,
  friendOptions,
  editingPost = null,
  initialMode = 'text',
  onClose,
  onPublished,
  onNotify,
}: CreatePostScreenProps) {
  const [text, setText] = useState('');
  const [audience, setAudience] = useState<PostAudience>('public');
  const [feeling, setFeeling] = useState('');
  const [taggedFriends, setTaggedFriends] = useState<string[]>([]);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState('');
  const [mediaType, setMediaType] = useState<PostMediaType>('none');

  const [audienceSheetOpen, setAudienceSheetOpen] = useState(false);
  const [feelingSheetOpen, setFeelingSheetOpen] = useState(false);
  const [tagSheetOpen, setTagSheetOpen] = useState(false);

  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const mediaInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (editingPost) {
      setText(editingPost.text || '');
      setAudience(editingPost.audience);
      setFeeling(editingPost.feeling || '');
      setTaggedFriends(editingPost.taggedFriends || []);
      setMediaFile(null);
      setMediaPreviewUrl(editingPost.mediaUrl || '');
      setMediaType(editingPost.mediaType || 'none');
    } else {
      setText('');
      setAudience('public');
      setFeeling(initialMode === 'life_event' ? '✨ Life event' : '');
      setTaggedFriends([]);
      setMediaFile(null);
      setMediaPreviewUrl('');
      setMediaType('none');
      if (initialMode === 'photo') {
        window.setTimeout(() => mediaInputRef.current?.click(), 120);
      }
    }
    setAudienceSheetOpen(false);
    setFeelingSheetOpen(false);
    setTagSheetOpen(false);
  }, [isOpen, editingPost, initialMode]);

  useEffect(() => {
    return () => {
      if (mediaPreviewUrl && mediaPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(mediaPreviewUrl);
      }
    };
  }, [mediaPreviewUrl]);

  if (!isOpen) return null;

  const currentAudienceMeta = AUDIENCE_META.find((a) => a.id === audience) || AUDIENCE_META[0];
  const AudienceIcon = currentAudienceMeta.icon;
  const canSubmit = Boolean(text.trim() || mediaFile || mediaPreviewUrl);

  const handleSelectMedia = (file: File) => {
    const isVid = file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
    if (!isImg && !isVid) {
      onNotify('Please pick an image or video file.');
      return;
    }
    if (mediaPreviewUrl && mediaPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(mediaPreviewUrl);
    }
    setMediaFile(file);
    setMediaPreviewUrl(URL.createObjectURL(file));
    setMediaType(isVid ? 'video' : 'image');
  };

  const handleClearMedia = () => {
    if (mediaPreviewUrl && mediaPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(mediaPreviewUrl);
    }
    setMediaFile(null);
    setMediaPreviewUrl('');
    setMediaType('none');
  };

  const toggleTaggedFriend = (friendName: string) => {
    setTaggedFriends((prev) =>
      prev.includes(friendName)
        ? prev.filter((n) => n !== friendName)
        : prev.length < 15
          ? [...prev, friendName]
          : prev
    );
  };

  const handleSubmit = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    try {
      if (editingPost && !editingPost.isSample) {
        await updateProfilePost({
          postId: editingPost.id,
          text,
          audience,
          feeling,
          taggedFriends,
        });
        onNotify('Post updated.');
        onPublished(editingPost.id);
        onClose();
        return;
      }

      let uploadedUrl = '';
      let uploadedStoragePath: string | undefined;
      let finalMediaType: PostMediaType = 'none';

      if (mediaFile) {
        setUploadPct(5);
        const uploaded = await uploadPostMedia({
          uid: author.uid,
          file: mediaFile,
          onProgress: (pct) => setUploadPct(pct),
        });
        uploadedUrl = uploaded.url;
        uploadedStoragePath = uploaded.storagePath;
        finalMediaType = uploaded.mediaType;
      }

      const postId = await createProfilePost({
        author,
        text,
        mediaUrl: uploadedUrl,
        mediaType: finalMediaType,
        storagePath: uploadedStoragePath,
        audience,
        feeling,
        taggedFriends,
      });

      onNotify('Posted to your profile!');
      onPublished(postId);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setUploadPct(null);
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={editingPost ? 'Edit post' : 'Create post'}
      className="fixed inset-0 z-[85] bg-black/85 backdrop-blur-sm flex justify-center overflow-y-auto sm:py-6"
    >
      <div className="w-full max-w-2xl min-h-full sm:min-h-0 sm:rounded-3xl border border-white/[0.08] bg-[#0B0B10] text-[#FAFAFA] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-[#101016]/95 backdrop-blur-md px-3.5 py-2.5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#FAFAFA] hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="font-display text-lg font-extrabold text-[#FAFAFA]">
              {editingPost ? 'Edit post' : 'Create post'}
            </h1>
          </div>
          <button
            type="button"
            disabled={!canSubmit || submitting}
            onClick={() => void handleSubmit()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-[#E6A93C] to-[#F5C563] px-5 text-xs font-bold text-[#050507] hover:brightness-105 active:scale-95 disabled:bg-[#1C1C26] disabled:from-[#1C1C26] disabled:to-[#1C1C26] disabled:text-[#71717A] transition-all cursor-pointer"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{submitting ? 'Posting...' : editingPost ? 'Save' : 'Post'}</span>
          </button>
        </header>

        {/* Author + Audience + Chips */}
        <div className="flex-1 p-4 sm:p-5 space-y-3 overflow-y-auto">
          <div className="flex items-start gap-3">
            <UserAvatar name={author.name} avatarUrl={author.avatar} size="md" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="text-sm font-bold text-[#FAFAFA] leading-snug">
                {author.name}
                {feeling && (
                  <span className="font-normal text-[#A1A1AA]"> is feeling {feeling}</span>
                )}
                {taggedFriends.length > 0 && (
                  <span className="font-normal text-[#A1A1AA]">
                    {' '}
                    with <strong className="text-[#FAFAFA]">{taggedFriends.join(', ')}</strong>
                  </span>
                )}
              </p>
              <button
                type="button"
                onClick={() => setAudienceSheetOpen(true)}
                className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#16161F] px-3 py-1 text-xs font-bold text-[#FAFAFA] hover:border-[#E6A93C]/50 cursor-pointer"
              >
                <AudienceIcon className="h-3.5 w-3.5 text-[#E6A93C]" />
                <span>{currentAudienceMeta.label}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[#A1A1AA]" />
              </button>
            </div>
          </div>

          <textarea
            rows={5}
            autoFocus
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={`What's on your mind, ${author.name.split(' ')[0]}?`}
            className="w-full pt-2 bg-transparent text-[16px] leading-relaxed text-[#FAFAFA] placeholder:text-[#71717A] focus:outline-none resize-none"
          />

          {/* Selected Media Preview */}
          {mediaPreviewUrl && (
            <div className="relative overflow-hidden rounded-2xl border border-white/[0.1] bg-black">
              {!editingPost && (
                <button
                  type="button"
                  onClick={handleClearMedia}
                  aria-label="Remove media"
                  className="absolute right-2.5 top-2.5 z-10 flex h-9 w-9 items-center justify-center rounded-full bg-black/75 text-white hover:bg-black cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
              {mediaType === 'video' ? (
                <video
                  src={mediaPreviewUrl}
                  controls
                  playsInline
                  className="max-h-72 w-full object-contain bg-black"
                />
              ) : (
                <img
                  src={mediaPreviewUrl}
                  alt="Post attachment preview"
                  className="max-h-80 w-full object-cover"
                />
              )}
            </div>
          )}

          {uploadPct !== null && (
            <div className="rounded-xl border border-[#E6A93C]/30 bg-[#E6A93C]/10 px-3 py-2 text-xs font-bold text-[#F5C563]">
              Uploading media... {uploadPct}%
            </div>
          )}
        </div>

        {/* Bottom Composer Actions */}
        <div className="border-t border-white/[0.08] bg-[#101016] p-3 space-y-1.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <input
            ref={mediaInputRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleSelectMedia(f);
            }}
          />

          {!editingPost && (
            <button
              type="button"
              onClick={() => mediaInputRef.current?.click()}
              className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-white/[0.06] active:scale-[0.98] transition-all cursor-pointer text-left"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-400">
                <ImagePlus className="h-4.5 w-4.5" />
              </span>
              <span className="text-sm font-semibold text-[#FAFAFA]">Photo / Video</span>
              <Video className="ml-auto h-4 w-4 text-[#A1A1AA]" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setTagSheetOpen(true)}
            className="w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-white/[0.06] active:scale-[0.98] transition-all cursor-pointer text-left"
          >
            <span className="inline-flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E6A93C]/15 text-[#E6A93C]">
                <UserPlus className="h-4.5 w-4.5" />
              </span>
              <span className="text-sm font-semibold text-[#FAFAFA]">Tag friends</span>
            </span>
            {taggedFriends.length > 0 && (
              <span className="text-xs font-bold text-[#F5C563]">
                {taggedFriends.length} tagged
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setFeelingSheetOpen(true)}
            className="w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-white/[0.06] active:scale-[0.98] transition-all cursor-pointer text-left"
          >
            <span className="inline-flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
                <Smile className="h-4.5 w-4.5" />
              </span>
              <span className="text-sm font-semibold text-[#FAFAFA]">Feeling / Activity</span>
            </span>
            {feeling && (
              <span className="text-xs font-semibold text-[#A1A1AA]">{feeling}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setFeeling((prev) => (prev === '✨ Life event' ? '' : '✨ Life event'));
            }}
            className="w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 hover:bg-white/[0.06] active:scale-[0.98] transition-all cursor-pointer text-left"
          >
            <span className="inline-flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-cyan-500/15 text-cyan-400">
                <Sparkles className="h-4.5 w-4.5" />
              </span>
              <span className="text-sm font-semibold text-[#FAFAFA]">Life event</span>
            </span>
            {feeling === '✨ Life event' && <Check className="h-4 w-4 text-[#E6A93C]" />}
          </button>
        </div>
      </div>

      {/* Audience Picker Modal */}
      {audienceSheetOpen && (
        <div
          onClick={() => setAudienceSheetOpen(false)}
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0E0E14] p-4 text-[#FAFAFA] shadow-2xl space-y-2"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
              <h2 className="font-display text-base font-extrabold">Who can see your post?</h2>
              <button
                type="button"
                onClick={() => setAudienceSheetOpen(false)}
                className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-[#171722] text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {AUDIENCE_META.map((opt) => {
              const Icon = opt.icon;
              const selected = audience === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setAudience(opt.id);
                    setAudienceSheetOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left cursor-pointer ${
                    selected ? 'bg-[#E6A93C]/15 border border-[#E6A93C]/35' : 'hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#191924]">
                      <Icon className={`h-4.5 w-4.5 ${selected ? 'text-[#E6A93C]' : 'text-[#FAFAFA]'}`} />
                    </span>
                    <div>
                      <p className="text-sm font-bold text-[#FAFAFA]">{opt.label}</p>
                      <p className="text-xs text-[#A1A1AA]">{opt.desc}</p>
                    </div>
                  </div>
                  {selected && <Check className="h-4.5 w-4.5 text-[#E6A93C]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Feeling Picker Modal */}
      {feelingSheetOpen && (
        <div
          onClick={() => setFeelingSheetOpen(false)}
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0E0E14] p-4 text-[#FAFAFA] shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
              <h2 className="font-display text-base font-extrabold">How are you feeling?</h2>
              <button
                type="button"
                onClick={() => setFeelingSheetOpen(false)}
                className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-[#171722] text-[#A1A1AA] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {FEELING_OPTIONS.map((item) => {
                const selected = feeling === item;
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      setFeeling(selected ? '' : item);
                      setFeelingSheetOpen(false);
                    }}
                    className={`min-h-[44px] rounded-xl border px-3 text-left text-xs font-bold cursor-pointer ${
                      selected
                        ? 'border-[#E6A93C] bg-[#E6A93C]/15 text-[#F5C563]'
                        : 'border-white/[0.08] bg-[#15151E] text-[#FAFAFA] hover:border-white/20'
                    }`}
                  >
                    {item}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Tag Friends Picker Modal */}
      {tagSheetOpen && (
        <div
          onClick={() => setTagSheetOpen(false)}
          className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl border border-white/[0.1] bg-[#0E0E14] p-4 text-[#FAFAFA] shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
              <h2 className="font-display text-base font-extrabold">Tag friends</h2>
              <button
                type="button"
                onClick={() => setTagSheetOpen(false)}
                className="min-h-[38px] rounded-full bg-[#E6A93C] px-4 text-xs font-bold text-[#050507] hover:bg-[#F5C563] cursor-pointer"
              >
                Done
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto space-y-1.5">
              {friendOptions.map((f) => {
                const tagged = taggedFriends.includes(f.name);
                return (
                  <button
                    key={f.uid}
                    type="button"
                    onClick={() => toggleTaggedFriend(f.name)}
                    className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 cursor-pointer ${
                      tagged ? 'bg-[#E6A93C]/15 border border-[#E6A93C]/35' : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar name={f.name} avatarUrl={f.avatar} size="sm" />
                      <span className="text-sm font-semibold truncate">{f.name}</span>
                    </span>
                    {tagged && <Check className="h-4 w-4 text-[#E6A93C]" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
