import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  onIdTokenChanged,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  authPersistenceReady,
  db,
  getFreshIdToken,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  checkUsernameAvailability,
  claimOrUpdateUsernameTransaction,
  ensureMemberProfileWithUsername,
} from '../services/socialService';
import { syncAuthTokenToServiceWorkers } from '../services/pushNotificationsService';
import { validateUsername } from '../utils/username';
import type { Movie, MovieGenre } from '../types/cinema';

export interface UserProfile {
  uid: string;
  displayName: string;
  username?: string;
  bio?: string;
  avatarUrl?: string;
  favoriteGenre?: MovieGenre;
  followersCount?: number;
  followingCount?: number;
  reelsCount?: number;
  role?: 'user' | 'admin';
  usernameConfirmed?: boolean;
  usernameChangedAtMs?: number;
  isPrivate?: boolean;
}

export interface SavedMovieEntry {
  movieId: string;
  userId: string;
  title: string;
  genre: string;
  quality: string;
  year: number;
  posterUrl: string;
}

export interface ProfileSocialPatch {
  username?: string;
  bio?: string;
  avatarUrl?: string;
  isPrivate?: boolean;
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  savedMovies: SavedMovieEntry[];
  authReady: boolean;
  isAdmin: boolean;
  authRedirectError: unknown | null;
  redirectSignInSucceeded: boolean;
  clearAuthRedirectError: () => void;
  clearRedirectSignInSucceeded: () => void;
  signUpWithEmail: (
    email: string,
    password: string,
    displayName: string,
    preferredUsername?: string
  ) => Promise<void>;
  logInWithEmail: (email: string, password: string) => Promise<void>;
  logInWithGoogle: (options?: { preferRedirect?: boolean }) => Promise<'popup' | 'redirect'>;
  logInWithGoogleCredential: (
    tokens: string | { idToken?: string | null; accessToken?: string | null }
  ) => Promise<void>;
  logOut: () => Promise<void>;
  updateUserProfile: (
    displayName: string,
    favoriteGenre?: MovieGenre,
    socialPatch?: ProfileSocialPatch
  ) => Promise<void>;
  toggleSaveMovie: (movie: Movie) => Promise<boolean>;
  isMovieSaved: (movieId: string) => boolean;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const BOOTSTRAP_ADMIN_EMAIL = 'madubachigozie00@gmail.com';
const REDIRECT_PENDING_KEY = 'tsm_google_redirect_pending';
const AuthContext = createContext<AuthContextValue | null>(null);
const pendingUserInit = new Map<string, Promise<void>>();

function sanitizeDisplayName(name: string, fallbackEmail?: string | null): string {
  const cleaned = name.trim().slice(0, 40);
  if (cleaned) return cleaned;
  if (fallbackEmail) {
    return fallbackEmail.split('@')[0].slice(0, 40) || 'Member';
  }
  return 'Member';
}

export function sanitizeUsername(raw: string, uid: string, fallbackName?: string): string {
  const source = (raw || fallbackName || 'member').toLowerCase().replace(/[^a-z0-9_.]/g, '');
  const base = source.slice(0, 22);
  if (base.length >= 3) {
    return base;
  }
  const suffix = uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 5) || 'user1';
  return `temple_${suffix}`.slice(0, 30);
}

function ensureUserDocuments(
  user: User,
  preferredName?: string,
  preferredUsername?: string
): Promise<void> {
  const existingPromise = pendingUserInit.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const run = (async () => {
    const displayName = sanitizeDisplayName(
      preferredName || user.displayName || '',
      user.email
    );
    const defaultAvatarUrl = (user.photoURL || '').slice(0, 1000);
    const isBootstrapAdmin = Boolean(
      user.emailVerified && user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
    );

    let existingBio = '';
    let existingUsername = preferredUsername || '';
    let existingAvatarUrl = defaultAvatarUrl;
    let existingFavoriteGenre: string | undefined;

    const publicPath = `users/${user.uid}/public/profile`;
    const publicRef = doc(db, 'users', user.uid, 'public', 'profile');
    try {
      const snap = await getDocFromServer(publicRef);
      if (snap.exists()) {
        const d = snap.data() as Record<string, unknown>;
        if (typeof d.bio === 'string') existingBio = d.bio.slice(0, 240);
        if (!existingUsername && typeof d.username === 'string' && d.username.length >= 3) {
          existingUsername = d.username.slice(0, 30);
        }
        if (typeof d.avatarUrl === 'string') existingAvatarUrl = d.avatarUrl.slice(0, 1000);
        if (typeof d.favoriteGenre === 'string') existingFavoriteGenre = d.favoriteGenre.slice(0, 32);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, publicPath);
    }

    let resolvedRole: 'user' | 'admin' = isBootstrapAdmin ? 'admin' : 'user';
    const ensuredMember = await ensureMemberProfileWithUsername({
      uid: user.uid,
      displayName,
      avatarUrl: existingAvatarUrl,
      preferredUsername: existingUsername || undefined,
      role: resolvedRole,
    });

    const memberProfilePath = `profiles/${user.uid}`;
    const memberProfileRef = doc(db, 'profiles', user.uid);
    try {
      const memberSnap = await getDocFromServer(memberProfileRef);
      if (memberSnap.exists()) {
        const memberData = memberSnap.data() as { role?: unknown };
        if (memberData.role === 'admin') {
          resolvedRole = 'admin';
        } else if (isBootstrapAdmin) {
          resolvedRole = 'admin';
          await updateDoc(memberProfileRef, {
            role: 'admin',
            updatedAt: serverTimestamp(),
          });
        } else if (memberData.role !== 'user') {
          await updateDoc(memberProfileRef, {
            role: 'user',
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, memberProfilePath);
    }

    const syncedUsername = ensuredMember.username || sanitizeUsername(existingUsername, user.uid, displayName);
    try {
      await setDoc(
        publicRef,
        {
          uid: user.uid,
          displayName,
          username: syncedUsername,
          bio: existingBio,
          avatarUrl: existingAvatarUrl,
          ...(existingFavoriteGenre ? { favoriteGenre: existingFavoriteGenre } : {}),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, publicPath);
    }

    if (isBootstrapAdmin && user.email) {
      const adminDocRef = doc(db, 'admins', user.uid);
      try {
        const adminSnap = await getDocFromServer(adminDocRef);
        if (!adminSnap.exists()) {
          await setDoc(adminDocRef, {
            uid: user.uid,
            email: user.email.slice(0, 160),
            grantedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
      }
    }

    if (resolvedRole === 'admin') {
      const recipientRef = doc(db, 'adminRecipients', user.uid);
      try {
        const recipientSnap = await getDocFromServer(recipientRef);
        if (!recipientSnap.exists()) {
          await setDoc(recipientRef, {
            uid: user.uid,
            grantedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `adminRecipients/${user.uid}`);
      }
    }

    const messengerUserPath = `users/${user.uid}`;
    const messengerUserRef = doc(db, 'users', user.uid);
    try {
      const mSnap = await getDocFromServer(messengerUserRef);
      if (!mSnap.exists()) {
        await setDoc(messengerUserRef, {
          id: user.uid,
          uid: user.uid,
          name: displayName,
          displayName,
          username: syncedUsername,
          avatar: existingAvatarUrl,
          avatarUrl: existingAvatarUrl,
          bio: existingBio,
          followersCount: ensuredMember.followersCount ?? 0,
          followingCount: ensuredMember.followingCount ?? 0,
          reelsCount: ensuredMember.reelsCount ?? 0,
          isOnline: true,
          lastSeen: serverTimestamp(),
          showActive: true,
          note: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingM = mSnap.data() as Record<string, unknown>;
        if (
          existingM.username !== syncedUsername ||
          existingM.displayName !== displayName ||
          existingM.uid !== user.uid ||
          existingM.avatarUrl !== existingAvatarUrl
        ) {
          await updateDoc(messengerUserRef, {
            uid: user.uid,
            name: displayName,
            displayName,
            username: syncedUsername,
            avatar: existingAvatarUrl,
            avatarUrl: existingAvatarUrl,
            bio: existingBio,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, messengerUserPath);
    }

    if (user.email) {
      const privatePath = `users/${user.uid}/private/account`;
      const privateRef = doc(db, 'users', user.uid, 'private', 'account');
      try {
        const privSnap = await getDocFromServer(privateRef);
        if (!privSnap.exists()) {
          await setDoc(privateRef, {
            uid: user.uid,
            email: user.email.slice(0, 160),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, privatePath);
      }
    }
  })().finally(() => {
    pendingUserInit.delete(user.uid);
  });

  pendingUserInit.set(user.uid, run);
  return run;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [savedMovies, setSavedMovies] = useState<SavedMovieEntry[]>([]);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authRedirectError, setAuthRedirectError] = useState<unknown | null>(null);
  const [redirectSignInSucceeded, setRedirectSignInSucceeded] = useState(false);

  const clearAuthRedirectError = useCallback(() => setAuthRedirectError(null), []);
  const clearRedirectSignInSucceeded = useCallback(() => setRedirectSignInSucceeded(false), []);

  useEffect(() => {
    let active = true;
    let hadPendingRedirect = false;
    try {
      hadPendingRedirect = sessionStorage.getItem(REDIRECT_PENDING_KEY) === '1';
      if (hadPendingRedirect) {
        sessionStorage.removeItem(REDIRECT_PENDING_KEY);
      }
    } catch {
      // Ignore sessionStorage read error
    }

    void getRedirectResult(auth)
      .then((result) => {
        if (!active) return;
        if (result?.user) {
          setRedirectSignInSucceeded(true);
          void ensureUserDocuments(result.user).catch(() => {
            // Error already logged by handleFirestoreError
          });
        } else if (hadPendingRedirect && !auth.currentUser) {
          setAuthRedirectError(
            new Error(
              'Google redirect sign-in could not complete because your browser blocked cross-site cookies/storage. Try Continue with Google (pop-up) or Email/Password.'
            )
          );
        }
      })
      .catch((err) => {
        if (!active) return;
        console.warn('[Auth] Google redirect sign-in failed:', err);
        setAuthRedirectError(err);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

    void authPersistenceReady.then(() => {
      if (!active) return;
      unsub = onAuthStateChanged(auth, async (nextUser) => {
        if (!active) return;
        setUser(nextUser);
        setAuthReady(true);
        if (!nextUser) {
          setProfile(null);
          setSavedMovies([]);
          setIsAdmin(false);
          return;
        }

        const isBootstrapAdmin = Boolean(
          nextUser.emailVerified &&
            nextUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
        );

        let cachedDisplayName = sanitizeDisplayName(nextUser.displayName || '', nextUser.email);
        let cachedAdmin = isBootstrapAdmin;
        try {
          const rawHint = localStorage.getItem(`tsm_auth_hint_${nextUser.uid}`);
          if (rawHint) {
            const parsed = JSON.parse(rawHint) as { displayName?: string; isAdmin?: boolean };
            if (parsed.displayName) cachedDisplayName = parsed.displayName;
            if (!isBootstrapAdmin && typeof parsed.isAdmin === 'boolean') cachedAdmin = parsed.isAdmin;
          }
        } catch {
          // Ignore cache read error
        }

        setIsAdmin(cachedAdmin);
        setProfile({
          uid: nextUser.uid,
          displayName: cachedDisplayName,
        });

        // Run Firestore user doc sync in background so auth & admin UI are instant
        void ensureUserDocuments(nextUser).catch(() => {
          // Error already logged cleanly by handleFirestoreError
        });

        if (!isBootstrapAdmin) {
          const adminPath = `admins/${nextUser.uid}`;
          let resolvedAdmin = false;
          try {
            const [adminSnap, memberSnap] = await Promise.all([
              getDocFromServer(doc(db, 'admins', nextUser.uid)).catch(() => null),
              getDocFromServer(doc(db, 'profiles', nextUser.uid)).catch(() => null),
            ]);
            const hasAdminDoc = Boolean(adminSnap?.exists());
            const profileRole =
              memberSnap && memberSnap.exists()
                ? (memberSnap.data() as { role?: unknown }).role
                : undefined;
            resolvedAdmin = hasAdminDoc || profileRole === 'admin';
            setIsAdmin(resolvedAdmin);
            console.log('[Auth] Admin role check:', {
              uid: nextUser.uid,
              role: resolvedAdmin ? 'admin' : 'user',
            });
            try {
              localStorage.setItem(
                `tsm_auth_hint_${nextUser.uid}`,
                JSON.stringify({ displayName: cachedDisplayName, isAdmin: resolvedAdmin })
              );
            } catch {
              // Ignore cache write error
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.includes('client is offline')) {
              try {
                handleFirestoreError(err, OperationType.GET, adminPath);
              } catch {
                // Error already logged cleanly by handleFirestoreError; keep auth session alive
              }
            }
          }
        } else {
          console.log('[Auth] Admin role check:', {
            uid: nextUser.uid,
            role: 'admin',
            bootstrap: true,
          });
        }
      });
    });

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = onIdTokenChanged(auth, async (nextUser) => {
      if (!active) return;
      if (!nextUser) {
        void syncAuthTokenToServiceWorkers({ uid: null, idToken: null });
        return;
      }
      try {
        const idToken = await nextUser.getIdToken();
        if (active) {
          void syncAuthTokenToServiceWorkers({ uid: nextUser.uid, idToken });
        }
      } catch (err) {
        const code = (err as { code?: string })?.code || 'auth/token-sync-failed';
        console.warn('[Auth] Failed syncing ID token to SW:', code, err);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  // Sync user's public profile & saved watchlist only when authenticated
  useEffect(() => {
    if (!authReady || !user) return;

    const profilePath = `users/${user.uid}/public/profile`;
    const profileRef = doc(db, 'users', user.uid, 'public', 'profile');
    const unsubProfile = onSnapshot(
      profileRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as {
            uid?: string;
            displayName?: string;
            username?: string;
            bio?: string;
            avatarUrl?: string;
            favoriteGenre?: MovieGenre;
          };
          setProfile((prev) => ({
            ...prev,
            uid: data.uid || user.uid,
            displayName: data.displayName || user.displayName || 'Member',
            username: data.username || prev?.username || sanitizeUsername('', user.uid, data.displayName),
            bio: typeof data.bio === 'string' ? data.bio : prev?.bio ?? '',
            avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : prev?.avatarUrl ?? (user.photoURL || ''),
            favoriteGenre: data.favoriteGenre ?? prev?.favoriteGenre,
          }));
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, profilePath);
      }
    );

    const memberProfilePath = `profiles/${user.uid}`;
    const memberProfileRef = doc(db, 'profiles', user.uid);
    const unsubMemberProfile = onSnapshot(
      memberProfileRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as {
            uid?: string;
            displayName?: string;
            username?: string;
            bio?: string;
            avatarUrl?: string;
            favoriteGenre?: MovieGenre;
            followersCount?: number;
            followingCount?: number;
            reelsCount?: number;
            role?: 'user' | 'admin';
            usernameConfirmed?: boolean;
            usernameChangedAt?: { toMillis?: () => number };
            isPrivate?: boolean;
          };
          const isBootstrap = Boolean(
            user.emailVerified && user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL
          );
          const role = data.role === 'admin' || isBootstrap ? 'admin' : 'user';
          if (role === 'admin') {
            setIsAdmin(true);
            void setDoc(
              doc(db, 'adminRecipients', user.uid),
              { uid: user.uid, grantedAt: serverTimestamp() },
              { merge: true }
            ).catch(() => {});
          }
          const changedAtMs =
            data.usernameChangedAt && typeof data.usernameChangedAt.toMillis === 'function'
              ? data.usernameChangedAt.toMillis()
              : undefined;
          setProfile((prev) => ({
            uid: data.uid || user.uid,
            displayName: data.displayName || prev?.displayName || user.displayName || 'Member',
            username: data.username || prev?.username || sanitizeUsername('', user.uid, data.displayName),
            bio: typeof data.bio === 'string' ? data.bio : prev?.bio ?? '',
            avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : prev?.avatarUrl ?? '',
            favoriteGenre: data.favoriteGenre ?? prev?.favoriteGenre,
            followersCount: Number(data.followersCount) || 0,
            followingCount: Number(data.followingCount) || 0,
            reelsCount: Number(data.reelsCount) || 0,
            role,
            usernameConfirmed: data.usernameConfirmed !== false,
            usernameChangedAtMs: changedAtMs ?? prev?.usernameChangedAtMs,
            isPrivate: Boolean(data.isPrivate),
          }));
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, memberProfilePath);
      }
    );

    const savedPath = `users/${user.uid}/savedMovies`;
    const savedCol = collection(db, 'users', user.uid, 'savedMovies');
    const unsubSaved = onSnapshot(
      savedCol,
      (snapshot) => {
        const items: SavedMovieEntry[] = snapshot.docs.map((d) => {
          const data = d.data() as SavedMovieEntry;
          return {
            movieId: data.movieId || d.id,
            userId: data.userId || user.uid,
            title: data.title || '',
            genre: data.genre || '',
            quality: data.quality || '',
            year: Number(data.year) || 2026,
            posterUrl: data.posterUrl || '',
          };
        });
        setSavedMovies(items);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, savedPath);
      }
    );

    return () => {
      unsubProfile();
      unsubMemberProfile();
      unsubSaved();
    };
  }, [authReady, user]);

  const signUpWithEmail = useCallback(
    async (
      email: string,
      password: string,
      displayName: string,
      preferredUsername?: string
    ) => {
      const cleanName = sanitizeDisplayName(displayName, email);
      let validatedUsername: string | undefined;
      if (preferredUsername !== undefined) {
        const check = validateUsername(preferredUsername);
        if (!check.valid) {
          throw new Error(check.error || 'Please choose a valid username.');
        }
        const avail = await checkUsernameAvailability({
          username: check.normalized,
          displayName: cleanName,
        });
        if (!avail.available) {
          throw new Error(avail.error || `@${check.normalized} is already taken.`);
        }
        validatedUsername = check.normalized;
      }

      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: cleanName });

      if (validatedUsername) {
        try {
          const claimed = await claimOrUpdateUsernameTransaction({
            uid: cred.user.uid,
            displayName: cleanName,
            avatarUrl: cred.user.photoURL || '',
            rawUsername: validatedUsername,
          });
          await ensureUserDocuments(cred.user, cleanName, claimed.username);
          setProfile({
            uid: cred.user.uid,
            displayName: cleanName,
            username: claimed.username,
            usernameConfirmed: true,
          });
          return;
        } catch (err) {
          // If taken at the exact instant of signup, still complete account doc creation or bubble clearly
          await ensureUserDocuments(cred.user, cleanName);
          throw err;
        }
      }

      await ensureUserDocuments(cred.user, cleanName);
      setProfile({ uid: cred.user.uid, displayName: cleanName });
    },
    []
  );

  const logInWithEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const logInWithGoogle = useCallback(
    async (options?: { preferRedirect?: boolean }): Promise<'popup' | 'redirect'> => {
      setAuthRedirectError(null);
      const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

      const startRedirect = async () => {
        try {
          sessionStorage.setItem(REDIRECT_PENDING_KEY, '1');
        } catch {
          // Ignore sessionStorage write error
        }
        await signInWithRedirect(auth, googleProvider);
      };

      if (options?.preferRedirect && !isInIframe) {
        await startRedirect();
        return 'redirect';
      }

      try {
        const cred = await signInWithPopup(auth, googleProvider);
        void ensureUserDocuments(cred.user).catch(() => {
          // Already logged by handleFirestoreError; do not block completed Google sign-in
        });
        return 'popup';
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (
          !isInIframe &&
          (code === 'auth/popup-blocked' ||
            code === 'auth/operation-not-supported-in-this-environment')
        ) {
          await startRedirect();
          return 'redirect';
        }
        throw err;
      }
    },
    []
  );

  const logInWithGoogleCredential = useCallback(
    async (tokens: string | { idToken?: string | null; accessToken?: string | null }) => {
      setAuthRedirectError(null);
      const idToken = typeof tokens === 'string' ? tokens : tokens.idToken ?? null;
      const accessToken = typeof tokens === 'string' ? null : tokens.accessToken ?? null;
      const credential = GoogleAuthProvider.credential(idToken, accessToken);
      const cred = await signInWithCredential(auth, credential);
      void ensureUserDocuments(cred.user).catch(() => {
        // Already logged by handleFirestoreError; do not block completed Google sign-in
      });
    },
    []
  );

  const logOut = useCallback(async () => {
    const current = auth.currentUser;
    if (current) {
      await updateDoc(doc(db, 'users', current.uid), {
        isOnline: false,
        lastSeen: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
    await signOut(auth);
  }, []);

  const updateUserProfile = useCallback(
    async (
      displayName: string,
      favoriteGenre?: MovieGenre,
      socialPatch?: ProfileSocialPatch
    ) => {
      if (!user) return;
      const cleanName = sanitizeDisplayName(displayName, user.email);
      await updateProfile(user, {
        displayName: cleanName,
        ...(socialPatch?.avatarUrl ? { photoURL: socialPatch.avatarUrl } : {}),
      }).catch(() => {});
      await ensureUserDocuments(user, cleanName);

      const cleanBio = socialPatch?.bio !== undefined ? socialPatch.bio.trim().slice(0, 240) : undefined;
      const cleanAvatar = socialPatch?.avatarUrl !== undefined ? socialPatch.avatarUrl.trim().slice(0, 1000) : undefined;
      let resolvedUsername = profile?.username;

      if (socialPatch?.username !== undefined) {
        const updatedMember = await claimOrUpdateUsernameTransaction({
          uid: user.uid,
          displayName: cleanName,
          avatarUrl: cleanAvatar ?? profile?.avatarUrl,
          rawUsername: socialPatch.username,
          extraProfileFields: {
            ...(cleanBio !== undefined ? { bio: cleanBio } : {}),
            ...(favoriteGenre ? { favoriteGenre } : {}),
            ...(socialPatch.isPrivate !== undefined ? { isPrivate: socialPatch.isPrivate } : {}),
          },
        });
        resolvedUsername = updatedMember.username;
      } else {
        const memberPath = `profiles/${user.uid}`;
        const memberRef = doc(db, 'profiles', user.uid);
        try {
          const memberPayload: Record<string, unknown> = {
            displayName: cleanName,
            updatedAt: serverTimestamp(),
          };
          if (favoriteGenre) memberPayload.favoriteGenre = favoriteGenre;
          if (cleanBio !== undefined) memberPayload.bio = cleanBio;
          if (cleanAvatar !== undefined) memberPayload.avatarUrl = cleanAvatar;
          if (socialPatch?.isPrivate !== undefined) memberPayload.isPrivate = socialPatch.isPrivate;
          await updateDoc(memberRef, memberPayload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, memberPath);
        }
      }

      const profilePath = `users/${user.uid}/public/profile`;
      const profileRef = doc(db, 'users', user.uid, 'public', 'profile');
      try {
        const payload: Record<string, unknown> = {
          displayName: cleanName,
          updatedAt: serverTimestamp(),
        };
        if (favoriteGenre) payload.favoriteGenre = favoriteGenre;
        if (resolvedUsername) payload.username = resolvedUsername;
        if (cleanBio !== undefined) payload.bio = cleanBio;
        if (cleanAvatar !== undefined) payload.avatarUrl = cleanAvatar;
        await updateDoc(profileRef, payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, profilePath);
      }

      const messengerPayload: Record<string, unknown> = {
        uid: user.uid,
        name: cleanName,
        displayName: cleanName,
        updatedAt: serverTimestamp(),
      };
      if (resolvedUsername) messengerPayload.username = resolvedUsername;
      if (cleanBio !== undefined) messengerPayload.bio = cleanBio;
      if (cleanAvatar !== undefined) {
        messengerPayload.avatar = cleanAvatar;
        messengerPayload.avatarUrl = cleanAvatar;
      }
      await updateDoc(doc(db, 'users', user.uid), messengerPayload).catch(() => {});
    },
    [user, profile?.username, profile?.avatarUrl]
  );

  const isMovieSaved = useCallback(
    (movieId: string) => savedMovies.some((m) => m.movieId === movieId),
    [savedMovies]
  );

  const toggleSaveMovie = useCallback(
    async (movie: Movie): Promise<boolean> => {
      if (!user) return false;
      const docPath = `users/${user.uid}/savedMovies/${movie.id}`;
      const docRef = doc(db, 'users', user.uid, 'savedMovies', movie.id);
      const alreadySaved = savedMovies.some((m) => m.movieId === movie.id);

      try {
        if (alreadySaved) {
          await deleteDoc(docRef);
          return false;
        } else {
          await setDoc(docRef, {
            movieId: movie.id.slice(0, 128),
            userId: user.uid,
            title: movie.title.slice(0, 140),
            genre: movie.genre.slice(0, 32),
            quality: movie.quality.slice(0, 24),
            year: Number(movie.year) || 2026,
            posterUrl: (movie.posterUrl || '/app-icon.jpg').slice(0, 500),
            addedAt: serverTimestamp(),
          });
          return true;
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, docPath);
      }
    },
    [user, savedMovies]
  );

  const getIdToken = useCallback(async (forceRefresh = false) => {
    return getFreshIdToken(forceRefresh);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        savedMovies,
        authReady,
        isAdmin,
        authRedirectError,
        redirectSignInSucceeded,
        clearAuthRedirectError,
        clearRedirectSignInSucceeded,
        signUpWithEmail,
        logInWithEmail,
        logInWithGoogle,
        logInWithGoogleCredential,
        logOut,
        updateUserProfile,
        toggleSaveMovie,
        isMovieSaved,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
