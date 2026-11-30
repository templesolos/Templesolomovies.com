import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Bell,
  Bookmark,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Clock,
  Copy,
  DoorOpen,
  ExternalLink,
  Eye,
  Flag,
  Gift,
  Globe,
  Heart,
  HelpCircle,
  Landmark,
  Lock,
  Mail,
  MessageCircle,
  Newspaper,
  Radio,
  Search,
  Send,
  Settings,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Store,
  Upload,
  UserCheck,
  UserCog,
  UserPlus,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { LANGUAGES, useLanguage, type AppLanguage } from '../../contexts/LanguageContext';
import { updateShowActiveSetting } from '../../services/messengerService';
import { getPublicShareOrigin } from '../../utils/appUpdater';
import {
  FLOATING_BUBBLES_EVENT,
  FLOATING_BUBBLES_STORAGE_KEY,
  loadFloatingBubblesConfig,
  setFloatingBubblesEnabled,
} from '../../utils/floatingBubbles';
import { TELEGRAM_CHANNEL_URL, WHATSAPP_CHANNEL_URL } from '../../types/cinema';
import { UserAvatar } from '../UserAvatar';
import { GeminiSparkleIcon } from './GeminiAIChatView';

export type MenuShortcutId =
  | 'messages'
  | 'groups'
  | 'friends'
  | 'reels'
  | 'marketplace'
  | 'gemini-ai'
  | 'pages'
  | 'saved'
  | 'memories'
  | 'birthdays'
  | 'events'
  | 'mobile-centre'
  | 'feeds'
  | 'templedate';

interface ShortcutDef {
  id: MenuShortcutId;
  label: string;
  badge?: string;
  comingSoonCopy?: string;
  renderIcon: () => ReactNode;
}

interface SavedAccountItem {
  uid: string;
  name: string;
  email: string;
  avatarUrl: string;
}

const SAVED_ACCOUNTS_KEY = 'tsm_saved_accounts_v1';
const CUSTOM_SHORTCUT_ORDER_KEY = 'tsm_menu_shortcut_order_v1';
const TEMPLEDATE_NOTIFY_KEY = 'tsm_templedate_notify_v1';
const COMING_SOON_NOTIFY_KEY = 'tsm_menu_coming_soon_notify_v1';

interface MenuViewProps {
  unreadNotificationsCount: number;
  unreadChatCount: number;
  pendingFriendRequestsCount: number;
  showActive: boolean;
  isAdmin?: boolean;
  pendingApprovalsCount?: number;
  mySubmissionsCount?: number;
  myPendingSubmissionsCount?: number;
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenAuth: (mode: 'login' | 'signup') => void;
  onOpenMessages: () => void;
  onOpenFriends: () => void;
  onOpenReels: () => void;
  onOpenGeminiAI: () => void;
  onOpenNotifications: () => void;
  onOpenAppSettings: () => void;
  onSelectLanguage?: (lang: AppLanguage) => void;
  onOpenAdminApprovals?: () => void;
  onOpenMySubmissions?: () => void;
  onLogOutToLogin: () => void;
  onNotify: (msg: string) => void;
}

function TempleDateIcon() {
  return (
    <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 via-pink-500 to-amber-500 text-white shadow-xs shrink-0">
      <Landmark className="h-4.5 w-4.5 -translate-x-0.5" />
      <Heart className="absolute -bottom-0.5 -right-0.5 h-4 w-4 fill-rose-600 text-white stroke-[2.2]" />
    </span>
  );
}

const SHORTCUT_DEFS: ShortcutDef[] = [
  {
    id: 'messages',
    label: 'Messages',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0084FF] to-[#00C6FF] text-white shrink-0">
        <MessageCircle className="h-5 w-5 fill-current" />
      </span>
    ),
  },
  {
    id: 'groups',
    label: 'Groups',
    comingSoonCopy: 'Join fan clubs, genre circles, and filmmaker watch groups right inside Temple Cinema.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1877F2]/15 text-[#1877F2] shrink-0">
        <UsersRound className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'friends',
    label: 'Friends',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1877F2]/15 text-[#1877F2] shrink-0">
        <Users className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'reels',
    label: 'Reels',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#F5533D] to-[#E1306C] text-white shrink-0">
        <Clapperboard className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'marketplace',
    label: 'Marketplace',
    comingSoonCopy: 'Discover collectibles, merch, digital soundtracks, and creator passes from the Temple community.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#00A499]/15 text-[#00A499] shrink-0">
        <Store className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'gemini-ai',
    label: 'Gemini AI',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#4285F4]/15 via-[#9B72CB]/15 to-[#D96570]/15 border border-[#9B72CB]/25 shrink-0">
        <GeminiSparkleIcon className="h-5.5 w-5.5" />
      </span>
    ),
  },
  {
    id: 'pages',
    label: 'Pages',
    comingSoonCopy: 'Follow verified studios, independent directors, and curated cinema pages.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F77737]/15 text-[#F77737] shrink-0">
        <Flag className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'saved',
    label: 'Saved',
    comingSoonCopy: 'A unified hub for all your bookmarked movies, music tracks, and favorite Reels.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#833AB4]/15 text-[#833AB4] shrink-0">
        <Bookmark className="h-5 w-5 fill-current" />
      </span>
    ),
  },
  {
    id: 'memories',
    label: 'Memories',
    comingSoonCopy: 'Revisit the movies, reels, and watch-party moments you loved on this day.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1877F2]/15 text-[#1877F2] shrink-0">
        <Clock className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'birthdays',
    label: 'Birthdays',
    comingSoonCopy: 'Celebrate your friends with movie gifts, notes, and special birthday wishes.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#1877F2]/15 text-[#1877F2] shrink-0">
        <Gift className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'events',
    label: 'Events',
    comingSoonCopy: 'RSVP to premieres, live director Q&As, and global Watch Party nights.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F02849]/15 text-[#F02849] shrink-0">
        <Calendar className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'mobile-centre',
    label: 'Mobile centre',
    comingSoonCopy: 'Manage mobile data saver, offline bundles, and Temple Cinema app updates in one spot.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#7C3AED]/15 text-[#7C3AED] shrink-0">
        <Radio className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'feeds',
    label: 'Feeds',
    comingSoonCopy: 'Chronological updates from friends, favorite genres, and Temple Cinema creators.',
    renderIcon: () => (
      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F59E0B]/15 text-[#D97706] shrink-0">
        <Newspaper className="h-5 w-5" />
      </span>
    ),
  },
  {
    id: 'templedate',
    label: 'Templedate',
    badge: 'Launching Soon',
    renderIcon: () => <TempleDateIcon />,
  },
];

function loadSavedAccounts(): SavedAccountItem[] {
  try {
    const raw = window.localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedAccountItem[]) : [];
  } catch {
    return [];
  }
}

function loadCustomOrder(): MenuShortcutId[] | null {
  try {
    const raw = window.localStorage.getItem(CUSTOM_SHORTCUT_ORDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length !== SHORTCUT_DEFS.length) return null;
    return parsed as MenuShortcutId[];
  } catch {
    return null;
  }
}

export function MenuView({
  unreadNotificationsCount,
  unreadChatCount,
  pendingFriendRequestsCount,
  showActive,
  isAdmin: isAdminProp,
  pendingApprovalsCount = 0,
  mySubmissionsCount = 0,
  myPendingSubmissionsCount = 0,
  onBack,
  onOpenProfile,
  onOpenAuth,
  onOpenMessages,
  onOpenFriends,
  onOpenReels,
  onOpenGeminiAI,
  onOpenNotifications,
  onOpenAppSettings,
  onSelectLanguage,
  onOpenAdminApprovals,
  onOpenMySubmissions,
  onLogOutToLogin,
  onNotify,
}: MenuViewProps) {
  const { user, profile, isAdmin: authIsAdmin, logOut } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const effectiveIsAdmin = Boolean(isAdminProp ?? authIsAdmin);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'default' | 'az' | 'reorder'>('default');
  const [customOrder, setCustomOrder] = useState<MenuShortcutId[]>(
    () => loadCustomOrder() || SHORTCUT_DEFS.map((s) => s.id)
  );

  const [switchAccountOpen, setSwitchAccountOpen] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState<SavedAccountItem[]>(() => loadSavedAccounts());

  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [languageExpanded, setLanguageExpanded] = useState(false);
  const [floatingBubblesOn, setFloatingBubblesOn] = useState<boolean>(
    () => loadFloatingBubblesConfig().enabled
  );
  const [helpExpanded, setHelpExpanded] = useState(false);
  const [updatingActive, setUpdatingActive] = useState(false);

  // Modals & placeholder screens
  const [inviteOpen, setInviteOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [templeDateOpen, setTempleDateOpen] = useState(false);
  const [templeDateNotified, setTempleDateNotified] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(TEMPLEDATE_NOTIFY_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [comingSoonFeature, setComingSoonFeature] = useState<ShortcutDef | null>(null);
  const [notifiedFeatures, setNotifiedFeatures] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem(COMING_SOON_NOTIFY_KEY);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  const [helpTopicModal, setHelpTopicModal] = useState<'help' | 'report' | 'contact' | null>(null);
  const [reportText, setReportText] = useState('');

  const displayName = profile?.displayName || user?.displayName || 'Guest Viewer';
  const avatarUrl = profile?.avatarUrl || user?.photoURL || '';
  const totalNotifications =
    unreadNotificationsCount +
    pendingFriendRequestsCount +
    (effectiveIsAdmin ? pendingApprovalsCount : 0);
  const shareUrl = getPublicShareOrigin();

  // Keep current signed-in user recorded in saved accounts list
  useEffect(() => {
    if (!user) return;
    const entry: SavedAccountItem = {
      uid: user.uid,
      name: profile?.displayName || user.displayName || 'Member',
      email: user.email || '',
      avatarUrl: profile?.avatarUrl || user.photoURL || '',
    };
    setSavedAccounts((prev) => {
      const next = [entry, ...prev.filter((a) => a.uid !== user.uid)].slice(0, 6);
      try {
        window.localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, [user, profile?.displayName, profile?.avatarUrl]);

  useEffect(() => {
    const syncBubbles = () => setFloatingBubblesOn(loadFloatingBubblesConfig().enabled);
    const onStorage = (e: StorageEvent) => {
      if (e.key === FLOATING_BUBBLES_STORAGE_KEY) syncBubbles();
    };
    window.addEventListener(FLOATING_BUBBLES_EVENT, syncBubbles);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(FLOATING_BUBBLES_EVENT, syncBubbles);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const orderedShortcuts = useMemo(() => {
    let base = [...SHORTCUT_DEFS];
    if (sortMode === 'az') {
      base.sort((a, b) => a.label.localeCompare(b.label));
    } else if (sortMode === 'reorder') {
      const byId = new Map(SHORTCUT_DEFS.map((s) => [s.id, s]));
      base = customOrder.map((id) => byId.get(id)).filter((s): s is ShortcutDef => Boolean(s));
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        (item.badge && item.badge.toLowerCase().includes(q))
    );
  }, [sortMode, customOrder, searchQuery]);

  const cycleSortMode = () => {
    if (sortMode === 'default') {
      setSortMode('az');
      onNotify('Shortcuts sorted A–Z');
    } else if (sortMode === 'az') {
      setSortMode('reorder');
      onNotify('Reorder mode: tap arrows to move shortcuts');
    } else {
      setSortMode('default');
      onNotify('Restored default shortcut order');
    }
  };

  const moveShortcut = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= customOrder.length) return;
    const next = [...customOrder];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    setCustomOrder(next);
    try {
      window.localStorage.setItem(CUSTOM_SHORTCUT_ORDER_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const handleShortcutPress = (item: ShortcutDef) => {
    if (sortMode === 'reorder') return;
    switch (item.id) {
      case 'messages':
        onOpenMessages();
        break;
      case 'friends':
        onOpenFriends();
        break;
      case 'reels':
        onOpenReels();
        break;
      case 'gemini-ai':
        onOpenGeminiAI();
        break;
      case 'templedate':
        setTempleDateOpen(true);
        break;
      default:
        setComingSoonFeature(item);
        break;
    }
  };

  const handleCopyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedInvite(true);
      onNotify('Website link copied!');
      window.setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      onNotify(`Share link: ${shareUrl}`);
    }
  };

  const handleSystemInviteShare = async () => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Join me on TEMPLE CINEMA',
          text: 'Watch movies, Reels, and chat with friends on templesolosmovies.com!',
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    void handleCopyInviteLink();
  };

  const handleToggleActiveStatus = async () => {
    if (!user) {
      onOpenAuth('login');
      return;
    }
    if (updatingActive) return;
    setUpdatingActive(true);
    try {
      const next = !showActive;
      await updateShowActiveSetting(user.uid, next);
      onNotify(next ? 'Active status turned on.' : 'Active status turned off.');
    } catch {
      onNotify('Could not update active status.');
    } finally {
      setUpdatingActive(false);
    }
  };

  const handleNotifyTempleDate = () => {
    setTempleDateNotified(true);
    try {
      window.localStorage.setItem(TEMPLEDATE_NOTIFY_KEY, '1');
    } catch {
      // Ignore storage error
    }
    onNotify("We'll notify you as soon as Templedate launches!");
  };

  const handleToggleComingSoonNotify = (id: MenuShortcutId, label: string) => {
    const next = { ...notifiedFeatures, [id]: true };
    setNotifiedFeatures(next);
    try {
      window.localStorage.setItem(COMING_SOON_NOTIFY_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    onNotify(`You'll be notified when ${label} launches!`);
  };

  const handleLogOutPress = async () => {
    await logOut();
    onLogOutToLogin();
  };

  // ================================================================
  // COMING SOON FEATURE PLACEHOLDER PAGE
  // ================================================================
  if (comingSoonFeature) {
    const isNotified = Boolean(notifiedFeatures[comingSoonFeature.id]);
    return (
      <div className="min-h-[calc(100dvh-64px)] w-full bg-[#F0F2F5] flex justify-center">
        <section
          aria-label={`${comingSoonFeature.label} Coming Soon`}
          className="w-full max-w-[440px] min-h-[calc(100dvh-64px)] bg-[#F0F2F5] px-3.5 py-3 flex flex-col"
        >
          <div className="flex items-center gap-2 pb-3">
            <button
              type="button"
              onClick={() => setComingSoonFeature(null)}
              aria-label="Back to Menu"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-white text-[#050505] shadow-xs hover:bg-[#E4E6EB] active:scale-95 transition-all cursor-pointer"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="font-display text-xl font-extrabold text-[#050505]">
              {comingSoonFeature.label}
            </h1>
          </div>

          <div className="my-auto rounded-3xl bg-white p-7 text-center shadow-[0_2px_8px_rgba(0,0,0,0.08)] space-y-4">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#F0F2F5]">
              {comingSoonFeature.renderIcon()}
            </div>
            <div className="space-y-1.5">
              <span className="inline-block rounded-full bg-[#E7F3FF] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#1877F2]">
                Coming soon
              </span>
              <h2 className="font-display text-xl font-extrabold text-[#050505]">
                {comingSoonFeature.label} is on the way
              </h2>
              <p className="text-xs leading-relaxed text-[#65676B]">
                {comingSoonFeature.comingSoonCopy ||
                  `${comingSoonFeature.label} is currently being crafted for Temple Cinema.`}
              </p>
            </div>
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() =>
                  handleToggleComingSoonNotify(comingSoonFeature.id, comingSoonFeature.label)
                }
                className={`min-h-[44px] w-full rounded-xl px-4 text-xs font-bold active:scale-[0.98] transition-all cursor-pointer ${
                  isNotified
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-[#1877F2] text-white hover:bg-[#166FE5]'
                }`}
              >
                {isNotified ? 'Notification Enabled ✓' : 'Notify me when available'}
              </button>
              <button
                type="button"
                onClick={() => setComingSoonFeature(null)}
                className="min-h-[44px] w-full rounded-xl bg-[#F0F2F5] px-4 text-xs font-bold text-[#050505] hover:bg-[#E4E6EB] active:scale-[0.98] transition-all cursor-pointer"
              >
                Back to Menu
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100dvh-64px)] w-full bg-[#F0F2F5] flex justify-center">
      <section
        aria-label="Menu"
        className="w-full max-w-[440px] px-3 pt-2 pb-24 lg:pb-10 space-y-3 text-[#050505]"
      >
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-2 py-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-[#050505] hover:bg-black/5 active:scale-95 transition-all cursor-pointer shrink-0"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="font-display text-2xl font-extrabold tracking-tight text-[#050505]">
              Menu
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={cycleSortMode}
              aria-label="Sort or reorder shortcuts"
              title={
                sortMode === 'default'
                  ? 'Sort A–Z or Reorder'
                  : sortMode === 'az'
                    ? 'Switch to Reorder mode'
                    : 'Reset default order'
              }
              className={`min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full shadow-xs active:scale-95 transition-all cursor-pointer ${
                sortMode !== 'default'
                  ? 'bg-[#1877F2] text-white'
                  : 'bg-[#E4E6EB] text-[#050505] hover:bg-[#D8DADF]'
              }`}
            >
              <ArrowUpDown className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen((prev) => {
                  if (prev) setSearchQuery('');
                  return !prev;
                });
              }}
              aria-label="Search menu shortcuts"
              className={`min-h-[48px] min-w-[48px] inline-flex items-center justify-center rounded-full shadow-xs active:scale-95 transition-all cursor-pointer ${
                searchOpen
                  ? 'bg-[#1877F2] text-white'
                  : 'bg-[#E4E6EB] text-[#050505] hover:bg-[#D8DADF]'
              }`}
            >
              <Search className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Search Filter Bar */}
        {searchOpen && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#65676B]" />
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Menu shortcuts..."
              className="w-full rounded-full bg-white border border-black/10 py-2.5 pl-10 pr-4 text-sm text-[#050505] placeholder:text-[#65676B] shadow-xs focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
            />
          </div>
        )}

        {sortMode !== 'default' && (
          <div className="flex items-center justify-between rounded-xl bg-[#E7F3FF] px-3 py-2 text-xs font-semibold text-[#1877F2]">
            <span>
              {sortMode === 'az'
                ? 'Sorted alphabetically (A–Z)'
                : 'Reorder mode active — use arrows on cards'}
            </span>
            <button
              type="button"
              onClick={() => setSortMode('default')}
              className="font-bold underline cursor-pointer"
            >
              Done
            </button>
          </div>
        )}

        {/* Top Stacked White Cards */}
        <div className="space-y-2.5">
          {/* 1. Profile Card */}
          <button
            type="button"
            onClick={() => {
              if (!user) {
                onOpenAuth('login');
                return;
              }
              onOpenProfile();
            }}
            className="w-full flex items-center justify-between gap-3 rounded-2xl bg-white p-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)] hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
          >
            <div className="flex items-center gap-3 min-w-0">
              <UserAvatar name={displayName} avatarUrl={avatarUrl} size="md" />
              <div className="min-w-0">
                <p className="text-[15px] font-bold text-[#050505] truncate">{displayName}</p>
                <p className="text-xs text-[#65676B]">
                  {user ? 'View your profile' : 'Log in to view your profile'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`relative flex h-7 w-7 items-center justify-center rounded-full border-2 ${
                  totalNotifications > 0
                    ? 'border-[#E41E3F] bg-[#E41E3F]/10 text-[#E41E3F]'
                    : 'border-[#D0D3D9] bg-[#F0F2F5] text-[#65676B]'
                }`}
              >
                <Bell className="h-3.5 w-3.5" />
                {totalNotifications > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E41E3F] px-1 text-[9px] font-bold text-white">
                    {totalNotifications > 99 ? '99+' : totalNotifications}
                  </span>
                )}
              </span>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#E4E6EB] text-[#050505]">
                <ChevronDown className="h-4 w-4" />
              </span>
            </div>
          </button>

          {/* 2. Switch Account Card (Expandable) */}
          <div className="rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08)] overflow-hidden">
            <button
              type="button"
              onClick={() => setSwitchAccountOpen((v) => !v)}
              aria-expanded={switchAccountOpen}
              className="w-full flex items-center justify-between gap-3 p-3.5 hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <UserAvatar name={displayName} avatarUrl={avatarUrl} size="sm" />
                <span className="text-sm font-semibold text-[#050505]">Switch account</span>
              </div>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#E4E6EB] text-[#050505] shrink-0">
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-200 ${
                    switchAccountOpen ? 'rotate-180' : ''
                  }`}
                />
              </span>
            </button>

            <div
              className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                switchAccountOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              }`}
            >
              <div className="overflow-hidden">
                <div className="border-t border-black/5 px-3.5 py-2.5 space-y-2 bg-[#FAFAFA]">
                  {savedAccounts.length === 0 ? (
                    <p className="text-xs text-[#65676B] py-1">
                      Sign in to save accounts for quick switching.
                    </p>
                  ) : (
                    savedAccounts.map((acc) => {
                      const isCurrent = user?.uid === acc.uid;
                      return (
                        <button
                          key={acc.uid}
                          type="button"
                          onClick={() => {
                            if (isCurrent) {
                              setSwitchAccountOpen(false);
                              return;
                            }
                            onOpenAuth('login');
                          }}
                          className="w-full flex items-center justify-between gap-2.5 rounded-xl bg-white px-3 py-2 border border-black/5 hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer text-left"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar name={acc.name} avatarUrl={acc.avatarUrl} size="sm" />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#050505] truncate">{acc.name}</p>
                              {acc.email && (
                                <p className="text-[11px] text-[#65676B] truncate">{acc.email}</p>
                              )}
                            </div>
                          </div>
                          {isCurrent ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#E7F3FF] px-2 py-0.5 text-[10px] font-bold text-[#1877F2]">
                              <Check className="h-3 w-3" />
                              Active
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-[#1877F2]">
                              Switch
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenAuth('login')}
                    className="w-full min-h-[38px] flex items-center justify-center gap-1.5 rounded-xl bg-[#E7F3FF] text-xs font-bold text-[#1877F2] hover:bg-[#DBEAFE] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Log in to another account</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 3. Invite Friends Card */}
          <button
            type="button"
            onClick={() => setInviteOpen(true)}
            className="w-full flex items-center justify-between gap-3 rounded-2xl bg-white p-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)] hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
          >
            <div className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FFE8EC] text-[#E41E3F]">
                <Heart className="h-4.5 w-4.5 fill-[#E41E3F]" />
              </span>
              <span className="text-sm font-semibold text-[#050505]">Invite friends</span>
            </div>
            <Share2 className="h-4 w-4 text-[#65676B]" />
          </button>

          {/* 4. Admin Pending Approvals Card (Admins Only) */}
          {effectiveIsAdmin && onOpenAdminApprovals && (
            <button
              type="button"
              onClick={onOpenAdminApprovals}
              className="w-full flex items-center justify-between gap-3 rounded-2xl bg-white p-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)] hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FFF4DB] text-[#D97706] shrink-0">
                  <ShieldCheck className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#050505] truncate">Admin</p>
                  <p className="text-xs text-[#65676B] truncate">Pending approvals</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {pendingApprovalsCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#E41E3F] px-1.5 text-[11px] font-bold text-white">
                    {pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-[#65676B]" />
              </div>
            </button>
          )}

          {/* 5. My submissions Card */}
          {user && onOpenMySubmissions && (
            <button
              type="button"
              onClick={onOpenMySubmissions}
              className="w-full flex items-center justify-between gap-3 rounded-2xl bg-white p-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)] hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E7F3FF] text-[#1877F2] shrink-0">
                  <Upload className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#050505] truncate">My submissions</p>
                  <p className="text-xs text-[#65676B] truncate">
                    Music &amp; movie requests
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {myPendingSubmissionsCount > 0 ? (
                  <span className="inline-flex items-center rounded-full bg-[#E5A93B]/20 px-2 py-0.5 text-[11px] font-bold text-[#B45309]">
                    {myPendingSubmissionsCount} pending
                  </span>
                ) : mySubmissionsCount > 0 ? (
                  <span className="inline-flex items-center rounded-full bg-[#F0F2F5] px-2 py-0.5 text-[11px] font-semibold text-[#65676B]">
                    {mySubmissionsCount}
                  </span>
                ) : null}
                <ChevronRight className="h-4 w-4 text-[#65676B]" />
              </div>
            </button>
          )}
        </div>

        {/* 2-Column Shortcut Grid */}
        <div className="pt-1">
          {orderedShortcuts.length === 0 ? (
            <div className="rounded-2xl bg-white p-6 text-center shadow-[0_1px_3px_rgba(0,0,0,0.08)]">
              <p className="text-sm font-bold text-[#050505]">No matching shortcuts</p>
              <p className="text-xs text-[#65676B] mt-1">Try another search keyword.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              {orderedShortcuts.map((item, idx) => (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleShortcutPress(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleShortcutPress(item);
                    }
                  }}
                  className="relative flex flex-col justify-between rounded-2xl bg-white p-3.5 shadow-[0_1px_3px_rgba(0,0,0,0.08)] hover:bg-[#FAFAFA] active:scale-[0.97] transition-all cursor-pointer select-none min-h-[76px]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.renderIcon()}
                    <div className="min-w-0 flex-1">
                      <span className="block text-[13.5px] font-bold text-[#050505] leading-tight truncate">
                        {item.label}
                      </span>
                      {item.id === 'messages' && unreadChatCount > 0 && (
                        <span className="mt-0.5 inline-block rounded-full bg-red-500 px-1.5 py-0.5 text-[9.5px] font-bold text-white leading-none">
                          {unreadChatCount} unread
                        </span>
                      )}
                      {item.id === 'friends' && pendingFriendRequestsCount > 0 && (
                        <span className="mt-0.5 inline-block rounded-full bg-[#1877F2] px-1.5 py-0.5 text-[9.5px] font-bold text-white leading-none">
                          {pendingFriendRequestsCount} requests
                        </span>
                      )}
                      {item.badge && (
                        <span className="mt-1 inline-block rounded-full bg-gradient-to-r from-rose-500 to-amber-500 px-2 py-0.5 text-[9.5px] font-bold text-white leading-none">
                          {item.badge}
                        </span>
                      )}
                    </div>
                  </div>

                  {sortMode === 'reorder' && (
                    <div className="mt-2 flex items-center justify-end gap-1 border-t border-black/5 pt-1.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveShortcut(idx, -1);
                        }}
                        aria-label={`Move ${item.label} earlier`}
                        className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#F0F2F5] text-[#050505] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedShortcuts.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          moveShortcut(idx, 1);
                        }}
                        aria-label={`Move ${item.label} later`}
                        className="h-7 w-7 inline-flex items-center justify-center rounded-lg bg-[#F0F2F5] text-[#050505] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Sections */}
        <div className="space-y-2.5 pt-1">
          {/* Settings & privacy */}
          <div className="rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08)] overflow-hidden">
            <button
              type="button"
              onClick={() => setSettingsExpanded((v) => !v)}
              aria-expanded={settingsExpanded}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3.5 hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
            >
              <span className="inline-flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E4E6EB] text-[#050505]">
                  <Settings className="h-4.5 w-4.5" />
                </span>
                <span className="text-[15px] font-bold text-[#050505]">
                  Settings &amp; privacy
                </span>
              </span>
              <ChevronDown
                className={`h-5 w-5 text-[#65676B] transition-transform duration-200 ${
                  settingsExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>

            <div
              className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                settingsExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              }`}
            >
              <div className="overflow-hidden">
                <div className="border-t border-black/5 px-3 pb-3 pt-2.5 space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) {
                        onOpenAuth('login');
                        return;
                      }
                      onOpenProfile();
                    }}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <UserCog className="h-4 w-4 text-[#65676B]" />
                    <span>Account settings</span>
                  </button>

                  <button
                    type="button"
                    onClick={onOpenAppSettings}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Lock className="h-4 w-4 text-[#65676B]" />
                    <span>Privacy</span>
                  </button>

                  <button
                    type="button"
                    onClick={onOpenAppSettings}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Settings className="h-4 w-4 text-[#65676B]" />
                    <span>{t('settingsTitle')}</span>
                  </button>

                  {/* Language Selector */}
                  <div className="rounded-xl bg-[#F7F8FA] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setLanguageExpanded((prev) => !prev)}
                      aria-expanded={languageExpanded}
                      className="w-full min-h-[48px] flex items-center justify-between gap-3 px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] transition-all cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-3">
                        <Globe className="h-4 w-4 text-[#65676B]" />
                        <span>{t('languageLabel')}</span>
                      </span>
                      <span className="inline-flex items-center gap-2 font-mono text-xs font-bold text-[#1877F2]">
                        <span>
                          {(LANGUAGES.find((l) => l.code === language) || LANGUAGES[0]).shortLabel}
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 text-[#65676B] transition-transform ${
                            languageExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </span>
                    </button>

                    {languageExpanded && (
                      <div className="border-t border-black/5 p-2 flex flex-wrap gap-2">
                        {LANGUAGES.map((lang) => {
                          const selected = lang.code === language;
                          return (
                            <button
                              key={lang.code}
                              type="button"
                              onClick={() => {
                                if (onSelectLanguage) {
                                  onSelectLanguage(lang.code);
                                } else {
                                  setLanguage(lang.code);
                                }
                                onNotify(`Language set to ${lang.nativeName}`);
                              }}
                              className={`min-h-[48px] inline-flex items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-[#1877F2] text-white'
                                  : 'bg-white text-[#050505] border border-black/10 hover:bg-[#F0F2F5]'
                              }`}
                            >
                              <span>{lang.nativeName}</span>
                              <span className="font-mono text-[11px] opacity-80">
                                {lang.shortLabel}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Share Temple Cinema */}
                  <button
                    type="button"
                    onClick={() => setInviteOpen(true)}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Share2 className="h-4 w-4 text-[#65676B]" />
                    <span>Share Temple Cinema</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (!user) {
                        onOpenAuth('login');
                        return;
                      }
                      onOpenNotifications();
                    }}
                    className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-3">
                      <Bell className="h-4 w-4 text-[#65676B]" />
                      <span>Notifications</span>
                    </span>
                    {unreadNotificationsCount > 0 && (
                      <span className="rounded-full bg-red-500 px-2 py-0.5 text-[10px] font-bold text-white">
                        {unreadNotificationsCount}
                      </span>
                    )}
                  </button>

                  <div className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 bg-[#F7F8FA]">
                    <span className="inline-flex items-center gap-3 text-xs font-semibold text-[#050505]">
                      <Eye className="h-4 w-4 text-emerald-600" />
                      <span>Show when I&apos;m active</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showActive}
                      disabled={updatingActive}
                      onClick={() => void handleToggleActiveStatus()}
                      className="min-h-[48px] min-w-[48px] inline-flex items-center justify-end cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          showActive ? 'bg-[#1877F2]' : 'bg-[#CCD0D5]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                            showActive ? 'translate-x-5.5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>

                  {/* Floating Chat & Translate Bubbles Toggle */}
                  <div className="w-full min-h-[48px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 bg-[#F7F8FA]">
                    <span className="inline-flex items-center gap-3 text-xs font-semibold text-[#050505]">
                      <MessageCircle className="h-4 w-4 text-[#1877F2]" />
                      <span>Floating chat &amp; translate bubbles</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={floatingBubblesOn}
                      onClick={() => {
                        const next = !floatingBubblesOn;
                        setFloatingBubblesOn(next);
                        setFloatingBubblesEnabled(next);
                        onNotify(next ? 'Floating bubbles turned on.' : 'Floating bubbles hidden.');
                      }}
                      className="min-h-[48px] min-w-[48px] inline-flex items-center justify-end cursor-pointer"
                    >
                      <span
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                          floatingBubblesOn ? 'bg-[#1877F2]' : 'bg-[#CCD0D5]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                            floatingBubblesOn ? 'translate-x-5.5' : 'translate-x-1'
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Help & support */}
          <div className="rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.08)] overflow-hidden">
            <button
              type="button"
              onClick={() => setHelpExpanded((v) => !v)}
              aria-expanded={helpExpanded}
              className="w-full flex items-center justify-between gap-3 px-3.5 py-3.5 hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer text-left"
            >
              <span className="inline-flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E4E6EB] text-[#050505]">
                  <HelpCircle className="h-4.5 w-4.5" />
                </span>
                <span className="text-[15px] font-bold text-[#050505]">Help &amp; support</span>
              </span>
              <ChevronDown
                className={`h-5 w-5 text-[#65676B] transition-transform duration-200 ${
                  helpExpanded ? 'rotate-180' : ''
                }`}
              />
            </button>

            <div
              className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                helpExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              }`}
            >
              <div className="overflow-hidden">
                <div className="border-t border-black/5 px-3 pb-3 pt-2 space-y-2">
                  <button
                    type="button"
                    onClick={() => setHelpTopicModal('help')}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <HelpCircle className="h-4 w-4 text-[#65676B]" />
                    <span>Help centre</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHelpTopicModal('report')}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <ShieldAlert className="h-4 w-4 text-[#65676B]" />
                    <span>Report a problem</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHelpTopicModal('contact')}
                    className="w-full min-h-[48px] flex items-center gap-3 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#050505] hover:bg-[#F0F2F5] active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Mail className="h-4 w-4 text-[#65676B]" />
                    <span>Contact us</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Actions */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm font-bold text-[#050505] shadow-[0_1px_3px_rgba(0,0,0,0.08)] hover:bg-[#FAFAFA] active:scale-[0.98] transition-all cursor-pointer"
          >
            <UserPlus className="h-4.5 w-4.5 text-[#1877F2]" />
            <span>Add Account</span>
          </button>

          {user ? (
            <button
              type="button"
              onClick={() => void handleLogOutPress()}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-2xl bg-[#E4E6EB] px-4 py-3 text-sm font-bold text-[#050505] hover:bg-[#D8DADF] active:scale-[0.98] transition-all cursor-pointer"
            >
              <DoorOpen className="h-4.5 w-4.5 text-[#E41E3F]" />
              <span>Log Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenAuth('login')}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-2xl bg-[#1877F2] px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#166FE5] active:scale-[0.98] transition-all cursor-pointer"
            >
              <UserCheck className="h-4.5 w-4.5" />
              <span>Log In</span>
            </button>
          )}
        </div>
      </section>

      {/* Invite Friends Share Sheet Modal */}
      {inviteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Invite friends"
          onClick={() => setInviteOpen(false)}
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[440px] rounded-t-3xl sm:rounded-2xl bg-white p-5 text-[#050505] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-black/10 pb-3">
              <div className="flex items-center gap-2">
                <Heart className="h-5 w-5 fill-[#E41E3F] text-[#E41E3F]" />
                <h2 className="font-display text-base font-extrabold">Invite friends</h2>
              </div>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                aria-label="Close"
                className="h-9 w-9 inline-flex items-center justify-center rounded-full bg-[#F0F2F5] text-[#050505] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-[#65676B] leading-relaxed">
              Share <strong className="text-[#050505]">templesolosmovies.com</strong> with your friends so they can stream movies, watch Reels, and message with you.
            </p>

            <div className="flex items-center gap-2 rounded-xl bg-[#F0F2F5] p-2 border border-black/5">
              <span className="flex-1 truncate px-2 font-mono text-xs text-[#050505]">
                {shareUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyInviteLink()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#1877F2] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#166FE5] active:scale-95 transition-all cursor-pointer shrink-0"
              >
                {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedInvite ? 'Copied' : 'Copy link'}</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handleSystemInviteShare()}
                className="min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl bg-[#F0F2F5] p-2 text-[11px] font-bold text-[#050505] hover:bg-[#E4E6EB] cursor-pointer"
              >
                <Share2 className="h-4 w-4 text-[#1877F2]" />
                <span>Share</span>
              </button>
              <a
                href={WHATSAPP_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl bg-emerald-50 p-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
              >
                <MessageCircle className="h-4 w-4" />
                <span>WhatsApp</span>
              </a>
              <a
                href={TELEGRAM_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl bg-sky-50 p-2 text-[11px] font-bold text-sky-700 hover:bg-sky-100"
              >
                <Send className="h-4 w-4" />
                <span>Telegram</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Templedate Coming Soon Modal */}
      {templeDateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Templedate Coming Soon"
          onClick={() => setTempleDateOpen(false)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-white p-6 text-center text-[#050505] shadow-2xl space-y-4"
          >
            <div className="mx-auto flex justify-center">
              <div className="scale-125">
                <TempleDateIcon />
              </div>
            </div>
            <div className="space-y-1.5">
              <span className="inline-block rounded-full bg-rose-100 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-600">
                Launching Soon
              </span>
              <h2 className="font-display text-lg font-extrabold text-[#050505]">
                Templedate
              </h2>
              <p className="text-xs leading-relaxed text-[#65676B]">
                Templedate is launching soon. Stay tuned!
              </p>
            </div>
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={handleNotifyTempleDate}
                className={`min-h-[44px] w-full rounded-xl px-4 text-xs font-bold active:scale-[0.98] transition-all cursor-pointer ${
                  templeDateNotified
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-gradient-to-r from-rose-500 to-amber-500 text-white shadow-sm'
                }`}
              >
                {templeDateNotified ? "You're on the notify list ✓" : 'Notify me'}
              </button>
              <button
                type="button"
                onClick={() => setTempleDateOpen(false)}
                className="min-h-[42px] w-full rounded-xl bg-[#F0F2F5] px-4 text-xs font-bold text-[#050505] hover:bg-[#E4E6EB] active:scale-[0.98] transition-all cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Help & Support Modals */}
      {helpTopicModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Help and Support"
          onClick={() => setHelpTopicModal(null)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white p-5 text-[#050505] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-black/10 pb-2.5">
              <h2 className="font-display text-base font-extrabold">
                {helpTopicModal === 'help'
                  ? 'Help Centre'
                  : helpTopicModal === 'report'
                    ? 'Report a Problem'
                    : 'Contact Us'}
              </h2>
              <button
                type="button"
                onClick={() => setHelpTopicModal(null)}
                className="h-8 w-8 inline-flex items-center justify-center rounded-full bg-[#F0F2F5] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {helpTopicModal === 'help' && (
              <div className="space-y-2.5 text-xs text-[#4B5563]">
                <div className="rounded-xl bg-[#F0F2F5] p-3">
                  <p className="font-bold text-[#050505]">Reels &amp; Music Uploads</p>
                  <p className="mt-0.5">
                    Reels go live right away. Community music submissions stay pending until admin approval.
                  </p>
                </div>
                <div className="rounded-xl bg-[#F0F2F5] p-3">
                  <p className="font-bold text-[#050505]">Friends-Only Messages &amp; Status</p>
                  <p className="mt-0.5">
                    Accept friend requests under Friends so you can chat in real time and view 24-hour statuses.
                  </p>
                </div>
              </div>
            )}

            {helpTopicModal === 'report' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!reportText.trim()) return;
                  setReportText('');
                  setHelpTopicModal(null);
                  onNotify('Thanks! Your problem report has been received.');
                }}
                className="space-y-3"
              >
                <textarea
                  rows={4}
                  required
                  value={reportText}
                  onChange={(e) => setReportText(e.target.value)}
                  placeholder="Describe what went wrong..."
                  className="w-full rounded-xl border border-black/15 bg-[#F0F2F5] p-3 text-xs text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
                />
                <button
                  type="submit"
                  className="min-h-[42px] w-full rounded-xl bg-[#1877F2] text-xs font-bold text-white cursor-pointer"
                >
                  Submit Report
                </button>
              </form>
            )}

            {helpTopicModal === 'contact' && (
              <div className="space-y-2 text-xs">
                <a
                  href={TELEGRAM_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between rounded-xl bg-sky-50 px-3.5 py-3 font-bold text-sky-700"
                >
                  <span>Telegram (@templesolosmovies)</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a
                  href={WHATSAPP_CHANNEL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between rounded-xl bg-emerald-50 px-3.5 py-3 font-bold text-emerald-700"
                >
                  <span>WhatsApp Channel</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <a
                  href="mailto:templecinema.legal@gmail.com"
                  className="flex items-center justify-between rounded-xl bg-[#F0F2F5] px-3.5 py-3 font-bold text-[#050505]"
                >
                  <span>templecinema.legal@gmail.com</span>
                  <Mail className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
