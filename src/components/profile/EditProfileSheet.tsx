import { useRef, useState } from 'react';
import {
  ArrowLeft,
  Cake,
  Camera,
  Heart,
  Loader2,
  MapPin,
  Pencil,
  User,
} from 'lucide-react';
import {
  updateProfileDetails,
  uploadProfileImage,
} from '../../services/profileService';
import type { MemberProfile } from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';
import { ImageCropModal } from './ImageCropModal';

interface EditProfileSheetProps {
  isOpen: boolean;
  member: MemberProfile;
  onClose: () => void;
  onSaved: () => void;
  onNotify: (msg: string) => void;
}

const RELATIONSHIP_OPTIONS = [
  '',
  'Single',
  'In a relationship',
  'Engaged',
  'Married',
  "It's complicated",
];

export function EditProfileSheet({
  isOpen,
  member,
  onClose,
  onSaved,
  onNotify,
}: EditProfileSheetProps) {
  const [name, setName] = useState(member.displayName);
  const [bio, setBio] = useState(member.bio || '');
  const [avatarUrl, setAvatarUrl] = useState(member.avatarUrl || '');
  const [coverPhoto, setCoverPhoto] = useState(member.coverPhoto || '');
  const [birthday, setBirthday] = useState(member.birthday || '');
  const [location, setLocation] = useState(member.location || '');
  const [relationship, setRelationship] = useState(member.relationship || '');

  const [cropTarget, setCropTarget] = useState<{ kind: 'avatar' | 'cover'; file: File } | null>(null);
  const [uploadPct, setUploadPct] = useState<{ kind: 'avatar' | 'cover'; pct: number } | null>(null);
  const [saving, setSaving] = useState(false);

  const avatarFileRef = useRef<HTMLInputElement | null>(null);
  const coverFileRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleCropConfirmed = async (croppedFile: File) => {
    if (!cropTarget) return;
    const kind = cropTarget.kind;
    setCropTarget(null);
    setUploadPct({ kind, pct: 5 });
    try {
      const uploadedUrl = await uploadProfileImage({
        uid: member.uid,
        kind,
        file: croppedFile,
        onProgress: (pct) => setUploadPct({ kind, pct }),
      });
      if (kind === 'avatar') {
        setAvatarUrl(uploadedUrl);
      } else {
        setCoverPhoto(uploadedUrl);
      }
      onNotify(`${kind === 'cover' ? 'Cover photo' : 'Profile photo'} ready — tap Save to apply.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploadPct(null);
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      onNotify('Name cannot be empty.');
      return;
    }
    setSaving(true);
    try {
      await updateProfileDetails(member.uid, {
        displayName: name.trim(),
        bio: bio.trim(),
        avatarUrl,
        coverPhoto,
        birthday: birthday.trim(),
        location: location.trim(),
        relationship: relationship.trim(),
      });
      onNotify('Profile updated.');
      onSaved();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit profile"
      className="fixed inset-0 z-[80] bg-[#F0F2F5] flex justify-center overflow-y-auto"
    >
      <div className="w-full max-w-[440px] min-h-full bg-white text-[#050505] shadow-xl flex flex-col">
        {/* Sticky Top Bar */}
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-white px-3 py-2.5 border-b border-black/10">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Back"
              className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-full hover:bg-[#F0F2F5] active:scale-95 transition-all cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="font-display text-lg font-extrabold">Edit profile</h1>
          </div>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || Boolean(uploadPct)}
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full bg-[#1877F2] px-4 text-xs font-bold text-white hover:bg-[#166FE5] active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{saving ? 'Saving...' : 'Save'}</span>
          </button>
        </header>

        <div className="flex-1 p-4 space-y-5 pb-12">
          {/* Profile Photo */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#050505]">Profile picture</h2>
              <button
                type="button"
                onClick={() => avatarFileRef.current?.click()}
                className="text-xs font-bold text-[#1877F2] hover:underline cursor-pointer"
              >
                Edit
              </button>
            </div>
            <div className="flex justify-center">
              <div className="relative">
                <UserAvatar name={name || member.displayName} avatarUrl={avatarUrl} size="xl" />
                <button
                  type="button"
                  onClick={() => avatarFileRef.current?.click()}
                  aria-label="Change profile picture"
                  className="absolute bottom-0 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-[#E4E6EB] text-[#050505] border-2 border-white shadow hover:bg-[#D8DADF] cursor-pointer"
                >
                  <Camera className="h-4 w-4" />
                </button>
              </div>
            </div>
            {uploadPct?.kind === 'avatar' && (
              <p className="text-center text-xs font-semibold text-[#1877F2]">
                Uploading avatar... {uploadPct.pct}%
              </p>
            )}
            <input
              ref={avatarFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) setCropTarget({ kind: 'avatar', file });
              }}
            />
          </div>

          <hr className="border-black/10" />

          {/* Cover Photo */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#050505]">Cover photo</h2>
              <button
                type="button"
                onClick={() => coverFileRef.current?.click()}
                className="text-xs font-bold text-[#1877F2] hover:underline cursor-pointer"
              >
                Edit
              </button>
            </div>
            <div
              onClick={() => coverFileRef.current?.click()}
              className="relative h-40 w-full overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 via-indigo-900 to-slate-900 cursor-pointer group"
            >
              {coverPhoto ? (
                <img
                  src={coverPhoto}
                  alt="Cover preview"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="h-full w-full flex flex-col items-center justify-center text-white/75 text-xs gap-1">
                  <Camera className="h-6 w-6" />
                  <span>Tap to add cover photo</span>
                </div>
              )}
              <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-lg bg-white/95 px-2.5 py-1.5 text-xs font-bold text-[#050505] shadow">
                <Camera className="h-3.5 w-3.5" />
                Change cover
              </span>
            </div>
            {uploadPct?.kind === 'cover' && (
              <p className="text-center text-xs font-semibold text-[#1877F2]">
                Uploading cover... {uploadPct.pct}%
              </p>
            )}
            <input
              ref={coverFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) setCropTarget({ kind: 'cover', file });
              }}
            />
          </div>

          <hr className="border-black/10" />

          {/* Bio & Identity */}
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#65676B] uppercase tracking-wider">
                <User className="h-3.5 w-3.5" />
                Name
              </span>
              <input
                type="text"
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your display name"
                className="w-full rounded-xl border border-black/15 bg-[#F7F8FA] px-3.5 py-2.5 text-sm font-semibold text-[#050505] focus:border-[#1877F2] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#65676B] uppercase tracking-wider">
                <Pencil className="h-3.5 w-3.5" />
                Bio
              </span>
              <textarea
                rows={3}
                maxLength={240}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Describe yourself, favorite genres, or cinema mood..."
                className="w-full rounded-xl border border-black/15 bg-[#F7F8FA] px-3.5 py-2.5 text-sm text-[#050505] focus:border-[#1877F2] focus:bg-white focus:outline-none resize-none"
              />
            </label>
          </div>

          <hr className="border-black/10" />

          {/* Details: Birthday, Location, Relationship */}
          <div className="space-y-3">
            <h2 className="text-base font-bold text-[#050505]">Personal details</h2>

            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#65676B]">
                <Cake className="h-3.5 w-3.5 text-[#1877F2]" />
                Birthday
              </span>
              <input
                type="text"
                maxLength={60}
                value={birthday}
                onChange={(e) => setBirthday(e.target.value)}
                placeholder="e.g. 1 March 2001"
                className="w-full rounded-xl border border-black/15 bg-[#F7F8FA] px-3.5 py-2.5 text-sm text-[#050505] focus:border-[#1877F2] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#65676B]">
                <MapPin className="h-3.5 w-3.5 text-rose-500" />
                Location
              </span>
              <input
                type="text"
                maxLength={100}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Lagos, Nigeria"
                className="w-full rounded-xl border border-black/15 bg-[#F7F8FA] px-3.5 py-2.5 text-sm text-[#050505] focus:border-[#1877F2] focus:bg-white focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#65676B]">
                <Heart className="h-3.5 w-3.5 text-pink-500" />
                Relationship status
              </span>
              <select
                value={relationship}
                onChange={(e) => setRelationship(e.target.value)}
                className="w-full rounded-xl border border-black/15 bg-[#F7F8FA] px-3.5 py-2.5 text-sm text-[#050505] focus:border-[#1877F2] focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="">Not specified</option>
                {RELATIONSHIP_OPTIONS.filter(Boolean).map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>

      <ImageCropModal
        isOpen={Boolean(cropTarget)}
        file={cropTarget?.file || null}
        kind={cropTarget?.kind || 'avatar'}
        onCancel={() => setCropTarget(null)}
        onConfirm={handleCropConfirmed}
      />
    </div>
  );
}
