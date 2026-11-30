import { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  User as UserIcon,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { checkUsernameAvailability } from '../services/socialService';
import { validateUsername } from '../utils/username';
import firebaseConfig from '../../firebase-applet-config.json';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: 'login' | 'signup';
  onClose: () => void;
  onSuccess?: (message: string) => void;
}

export function formatAuthError(
  err: unknown,
  provider: 'email' | 'google' = 'email'
): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const message = err instanceof Error ? err.message : String(err);
  const currentHost =
    typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  const suffix = code && !message.includes(code) ? ` (${code})` : '';

  if (code === 'auth/unauthorized-domain' || message.includes('unauthorized-domain')) {
    return `Domain "${currentHost}" is not authorized for Google Sign-In. Add "${currentHost}" in Firebase Console → Authentication → Settings → Authorized domains.${suffix}`;
  }
  if (code === 'auth/operation-not-allowed' || message.includes('operation-not-allowed')) {
    if (provider === 'google') {
      return `Google Sign-In is not enabled in Firebase Console (Authentication → Sign-in method → Google). Enable Google there and try again.${suffix}`;
    }
    return `Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password). Enable it there or sign in with Google below.${suffix}`;
  }
  if (code === 'auth/popup-blocked' || message.includes('popup-blocked')) {
    return `Your browser blocked the Google sign-in pop-up. Allow pop-ups for this site or try the alternate Google button below.${suffix}`;
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request'
  ) {
    return `Google sign-in pop-up closed before completing. Try Continue with Google again or use the alternate Google sign-in below.${suffix}`;
  }
  if (code === 'auth/network-request-failed') {
    return `Network error while connecting to Google Sign-In. Check your internet connection and try again.${suffix}`;
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return `An account already exists with this email using another sign-in method. Sign in with your email and password above.${suffix}`;
  }
  if (
    code === 'auth/web-storage-unsupported' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/internal-error'
  ) {
    return `Your browser or WebView blocked Google Sign-In pop-up storage/cookies. Open this site in Chrome or use the alternate Google sign-in below.${suffix}`;
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email already exists. Try logging in instead.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code === 'auth/weak-password') {
    return 'Password must be at least 6 characters long.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  return message ? `${message}${suffix}` : 'Authentication failed. Please try again.';
}

function GoogleGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 5c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.09 14.97 0 12 0 7.31 0 3.26 2.69 1.29 6.61l3.66 2.84C5.82 6.86 8.66 5 12 5z"
      />
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58l3.71 2.88c2.17-2 3.71-4.95 3.71-8.7z"
      />
      <path
        fill="#FBBC05"
        d="M4.95 14.55A7.2 7.2 0 0 1 4.58 12c0-.88.15-1.74.37-2.55L1.29 6.61A11.98 11.98 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l3.66-2.84z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.71-2.88c-1.08.72-2.45 1.16-4.22 1.16-3.34 0-6.18-1.86-7.05-4.45l-3.66 2.84C3.26 21.31 7.31 24 12 24z"
      />
    </svg>
  );
}

export function AuthModal({
  isOpen,
  initialMode = 'login',
  onClose,
  onSuccess,
}: AuthModalProps) {
  const {
    user,
    signUpWithEmail,
    logInWithEmail,
    logInWithGoogle,
    logInWithGoogleCredential,
    authRedirectError,
    clearAuthRedirectError,
  } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameChecking, setUsernameChecking] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(null);
  const [usernameError, setUsernameError] = useState('');
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleSubmitting, setIsGoogleSubmitting] = useState(false);
  const [googlePopupStalled, setGooglePopupStalled] = useState(false);
  const [googlePopupFailed, setGooglePopupFailed] = useState(false);
  const [gsiRendered, setGsiRendered] = useState(false);
  const [oauthTokenReady, setOauthTokenReady] = useState(false);
  const [authDomainStatus, setAuthDomainStatus] = useState<'checking' | 'reachable' | 'blocked'>('checking');

  const gsiContainerRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const onSuccessRef = useRef(onSuccess);
  const logInWithGoogleCredentialRef = useRef(logInWithGoogleCredential);
  const wasOpenRef = useRef(false);
  const didAutoCloseRef = useRef(false);
  const oauthTokenClientRef = useRef<{
    requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
  } | null>(null);

  onCloseRef.current = onClose;
  onSuccessRef.current = onSuccess;
  logInWithGoogleCredentialRef.current = logInWithGoogleCredential;

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  const isInAppWebView =
    typeof navigator !== 'undefined' &&
    /\b(FBAN|FBAV|Instagram|Line|WhatsApp|Telegram|TikTok|BytedanceWebview|wv)\b/i.test(
      navigator.userAgent
    );
  const isBusy = isSubmitting || isGoogleSubmitting;
  const showGoogleFallback = googlePopupStalled || googlePopupFailed || authDomainStatus === 'blocked';

  useEffect(() => {
    const justOpened = isOpen && !wasOpenRef.current;
    wasOpenRef.current = isOpen;

    if (!isOpen) {
      didAutoCloseRef.current = false;
      return;
    }

    if (justOpened) {
      setMode(initialMode);
      setIsGoogleSubmitting(false);
      setGooglePopupStalled(false);
      setUsernameChecking(false);
      setUsernameAvailable(null);
      setUsernameError('');
      setUsernameSuggestions([]);
      if (!authRedirectError) {
        setError('');
        setGooglePopupFailed(false);
      }
    }

    if (authRedirectError) {
      setError(formatAuthError(authRedirectError, 'google'));
      setGooglePopupFailed(true);
      clearAuthRedirectError();
    }
  }, [isOpen, initialMode, authRedirectError, clearAuthRedirectError]);

  // 400ms debounced username availability check in signup mode
  useEffect(() => {
    if (!isOpen || mode !== 'signup') return;
    const trimmed = username.trim();
    if (!trimmed) {
      setUsernameAvailable(null);
      setUsernameError('');
      setUsernameSuggestions([]);
      setUsernameChecking(false);
      return;
    }

    const local = validateUsername(trimmed);
    if (!local.valid) {
      setUsernameAvailable(false);
      setUsernameError(local.error || 'Invalid username.');
      setUsernameChecking(false);
      return;
    }

    let active = true;
    setUsernameChecking(true);
    const timer = window.setTimeout(() => {
      void checkUsernameAvailability({
        username: local.normalized,
        displayName,
      }).then((res) => {
        if (!active) return;
        setUsernameChecking(false);
        setUsernameAvailable(res.available);
        setUsernameError(res.error || '');
        setUsernameSuggestions(res.suggestions);
      });
    }, 400);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, mode, username, displayName]);

  useEffect(() => {
    if (!isOpen || !user) {
      didAutoCloseRef.current = false;
      return;
    }
    if (!didAutoCloseRef.current) {
      didAutoCloseRef.current = true;
      setIsGoogleSubmitting(false);
      setIsSubmitting(false);
      onCloseRef.current();
    }
  }, [isOpen, user]);

  useEffect(() => {
    if (!isOpen || !firebaseConfig.authDomain) return;
    let active = true;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 2500);
    setAuthDomainStatus('checking');

    fetch(`https://${firebaseConfig.authDomain}/__/auth/experiments.js`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(() => {
        if (active) setAuthDomainStatus('reachable');
      })
      .catch(() => {
        if (active) setAuthDomainStatus('blocked');
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
      });

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isGoogleSubmitting) {
      setGooglePopupStalled(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setGooglePopupStalled(true);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [isGoogleSubmitting]);

  useEffect(() => {
    if (!isOpen) return;
    const clientId = firebaseConfig.oAuthClientId;
    if (!clientId) return;

    let cancelled = false;
    type GoogleAccountsGlobal = {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: { theme?: string; size?: string; width?: number; text?: string }
          ) => void;
        };
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            callback: (resp: { access_token?: string; error?: string; error_description?: string }) => void;
            error_callback?: (err: { type?: string; message?: string }) => void;
          }) => {
            requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
          };
        };
      };
    };

    const setupGoogleIdentity = () => {
      if (cancelled) return;
      const g = (window as unknown as { google?: GoogleAccountsGlobal }).google;

      if (g?.accounts?.oauth2) {
        oauthTokenClientRef.current = g.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'openid email profile',
          callback: (resp) => {
            if (resp.error || !resp.access_token) {
              setIsGoogleSubmitting(false);
              if (resp.error !== 'access_denied') {
                setError(
                  resp.error_description ||
                    'Google direct OAuth did not complete. Please try again or use Email/Password.'
                );
                setGooglePopupFailed(true);
              }
              return;
            }
            setError('');
            setIsGoogleSubmitting(true);
            void logInWithGoogleCredentialRef
              .current({ accessToken: resp.access_token })
              .then(() => {
                onSuccessRef.current?.('Signed in with Google.');
                onCloseRef.current();
              })
              .catch((err) => {
                setError(formatAuthError(err, 'google'));
                setGooglePopupFailed(true);
              })
              .finally(() => {
                setIsGoogleSubmitting(false);
              });
          },
          error_callback: (err) => {
            setIsGoogleSubmitting(false);
            if (err?.type === 'popup_closed') {
              setError('Google sign-in pop-up closed before completing. Tap Continue as Google above or try again.');
            } else if (err?.type === 'popup_failed_to_open') {
              setError('Your browser blocked the Google sign-in pop-up. Allow pop-ups or tap the Google button below.');
            }
            setGooglePopupFailed(true);
          },
        });
        setOauthTokenReady(true);
      }

      if (g?.accounts?.id && gsiContainerRef.current) {
        gsiContainerRef.current.innerHTML = '';
        g.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (!resp.credential) return;
            setError('');
            setIsGoogleSubmitting(true);
            void logInWithGoogleCredentialRef
              .current(resp.credential)
              .then(() => {
                onSuccessRef.current?.('Signed in with Google.');
                onCloseRef.current();
              })
              .catch((err) => {
                setError(formatAuthError(err, 'google'));
                setGooglePopupFailed(true);
              })
              .finally(() => {
                setIsGoogleSubmitting(false);
              });
          },
        });
        g.accounts.id.renderButton(gsiContainerRef.current, {
          theme: 'filled_black',
          size: 'large',
          width: 320,
          text: 'continue_with',
        });
        setGsiRendered(gsiContainerRef.current.childElementCount > 0);
      }
    };

    let targetScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if ((window as unknown as { google?: GoogleAccountsGlobal }).google?.accounts?.id) {
      setupGoogleIdentity();
    } else if (targetScript) {
      targetScript.addEventListener('load', setupGoogleIdentity);
    } else {
      targetScript = document.createElement('script');
      targetScript.src = 'https://accounts.google.com/gsi/client';
      targetScript.async = true;
      targetScript.defer = true;
      targetScript.addEventListener('load', setupGoogleIdentity);
      document.head.appendChild(targetScript);
    }

    return () => {
      cancelled = true;
      targetScript?.removeEventListener('load', setupGoogleIdentity);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        setIsGoogleSubmitting(false);
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isSubmitting]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (mode === 'signup') {
      if (!displayName.trim()) {
        setError('Please enter a display name.');
        return;
      }
      const userCheck = validateUsername(username);
      if (!userCheck.valid) {
        setError(userCheck.error || 'Please choose a valid username.');
        return;
      }
      if (usernameAvailable === false) {
        setError(usernameError || 'This username is taken. Please pick another.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (mode === 'signup') {
        await signUpWithEmail(email, password, displayName, username);
        onSuccessRef.current?.(`Welcome to templesolosmovies.com, ${displayName.trim()}!`);
      } else {
        await logInWithEmail(email, password);
        onSuccessRef.current?.('Signed in to your account.');
      }
      onCloseRef.current();
    } catch (err) {
      setError(formatAuthError(err, 'email'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDirectGoogleOAuth = () => {
    if (!oauthTokenClientRef.current) return false;
    setError('');
    setGooglePopupFailed(false);
    setIsGoogleSubmitting(true);
    oauthTokenClientRef.current.requestAccessToken({ prompt: 'select_account' });
    return true;
  };

  const handleGoogleSignIn = async (preferRedirect = false) => {
    if (!preferRedirect && authDomainStatus === 'blocked' && handleDirectGoogleOAuth()) {
      return;
    }

    setError('');
    setGooglePopupFailed(false);
    setIsGoogleSubmitting(true);
    try {
      const flow = await logInWithGoogle({ preferRedirect });
      if (flow === 'popup') {
        onSuccessRef.current?.('Signed in with Google.');
        onCloseRef.current();
      }
    } catch (err) {
      const formatted = formatAuthError(err, 'google');
      if (authDomainStatus === 'blocked') {
        setError(
          `Your network could not reach ${firebaseConfig.authDomain}. Use the direct Google sign-in button below (connects straight to accounts.google.com) or Email/Password.`
        );
      } else {
        setError(formatted);
      }
      setGooglePopupFailed(true);
    } finally {
      setIsGoogleSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#09090B]/95 md:bg-[#09090B]/85 md:backdrop-blur-sm p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-[#27272A] bg-[#111114] shadow-2xl my-auto max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-[#27272A] px-6 py-4">
          <div className="flex items-center gap-3">
            <img
              src="/app-icon.jpg"
              alt="templesolosmovies.com"
              className="h-8 w-8 rounded-lg object-cover border border-[#27272A]"
            />
            <div>
              <h2
                id="auth-modal-title"
                className="font-display text-lg font-semibold text-[#FAFAFA]"
              >
                {mode === 'login' ? 'Log in to your account' : 'Create an account'}
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                Save movies, manage your uploads, and personalize chat
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setIsGoogleSubmitting(false);
              onClose();
            }}
            aria-label="Close authentication modal"
            className="rounded-lg p-2 text-[#A1A1AA] hover:bg-[#18181B] hover:text-[#FAFAFA] cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Login / Sign Up Switcher */}
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#09090B] p-1 border border-[#27272A]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'login'
                  ? 'bg-[#18181B] text-[#FAFAFA]'
                  : 'text-[#71717A] hover:text-[#D4D4D8]'
              }`}
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError('');
              }}
              className={`rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === 'signup'
                  ? 'bg-[#18181B] text-[#FAFAFA]'
                  : 'text-[#71717A] hover:text-[#D4D4D8]'
              }`}
            >
              Sign Up
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-xs text-red-200 leading-relaxed"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <label
                    htmlFor="auth-display-name"
                    className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                  >
                    Display Name
                  </label>
                  <div className="relative">
                    <UserIcon
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-display-name"
                      type="text"
                      required
                      maxLength={40}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. TempleSolo"
                      className="w-full rounded-lg border border-[#27272A] bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="auth-username"
                    className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                  >
                    Username
                  </label>
                  <div className="relative">
                    <AtSign
                      className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                      aria-hidden="true"
                    />
                    <input
                      id="auth-username"
                      type="text"
                      required
                      maxLength={20}
                      autoCapitalize="none"
                      autoCorrect="off"
                      value={username}
                      onChange={(e) =>
                        setUsername(e.target.value.toLowerCase().replace(/\s+/g, ''))
                      }
                      placeholder="choose_username"
                      className="w-full rounded-lg border border-[#27272A] bg-[#09090B] py-2.5 pl-9 pr-9 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                    />
                    {usernameChecking && (
                      <Loader2
                        className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-[#A1A1AA]"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  {!usernameChecking && usernameAvailable === true && (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Available</span>
                    </p>
                  )}
                  {!usernameChecking && usernameAvailable === false && (
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-red-400">
                      <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{usernameError || 'Taken'}</span>
                    </p>
                  )}
                  {usernameSuggestions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {usernameSuggestions.map((s) => (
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
              </>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                  aria-hidden="true"
                />
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-lg border border-[#27272A] bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
              >
                Password
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                  aria-hidden="true"
                />
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full rounded-lg border border-[#27272A] bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                />
              </div>
            </div>

            {mode === 'signup' && (
              <div>
                <label
                  htmlFor="auth-confirm-password"
                  className="block text-xs font-medium text-[#D4D4D8] mb-1.5"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <Lock
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71717A]"
                    aria-hidden="true"
                  />
                  <input
                    id="auth-confirm-password"
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    className="w-full rounded-lg border border-[#27272A] bg-[#09090B] py-2.5 pl-9 pr-3 text-sm text-[#FAFAFA] placeholder:text-[#71717A] focus:border-[#E5A93B] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isBusy}
              className="w-full rounded-lg bg-[#E5A93B] py-2.5 text-sm font-semibold text-[#09090B] hover:bg-[#F0B84F] disabled:opacity-50 cursor-pointer"
            >
              {isSubmitting
                ? 'Please wait...'
                : mode === 'login'
                ? 'Log In'
                : 'Create Account'}
            </button>
          </form>

          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-[#27272A]" />
            <span className="mx-3 shrink text-xs text-[#71717A]">or</span>
            <div className="flex-grow border-t border-[#27272A]" />
          </div>

          <div className="space-y-2.5">
            <div
              ref={gsiContainerRef}
              className={
                gsiRendered
                  ? 'flex justify-center min-h-[42px]'
                  : 'h-0 overflow-hidden opacity-0 pointer-events-none'
              }
            />

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleGoogleSignIn(false)}
              className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-[#27272A] bg-[#18181B] py-2.5 text-sm font-medium text-[#FAFAFA] hover:bg-[#27272A] disabled:opacity-60 cursor-pointer"
            >
              {isGoogleSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#E5A93B]" aria-hidden="true" />
                  <span>Connecting to Google...</span>
                </>
              ) : (
                <>
                  <GoogleGlyph />
                  <span>{gsiRendered ? 'Continue with Google (Pop-up)' : 'Continue with Google'}</span>
                </>
              )}
            </button>

            {isInAppWebView && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 leading-relaxed">
                In-app browsers (WhatsApp, Facebook, Instagram, Telegram) block Google Sign-In.
                Tap your browser menu and choose <strong>Open in Chrome</strong>, or sign in with
                Email above.
              </p>
            )}

            {showGoogleFallback && (
              <div className="rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-3 text-[11px] text-[#A1A1AA] space-y-2.5">
                <p>
                  {authDomainStatus === 'blocked'
                    ? `Your network blocked ${firebaseConfig.authDomain}. Use Direct Google OAuth or the Google button above:`
                    : isInIframe
                    ? 'If the Google pop-up was blocked or stalled inside the preview:'
                    : 'Having trouble with the Google pop-up on this device? Try an alternate sign-in method:'}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {oauthTokenReady && (
                    <button
                      type="button"
                      onClick={() => void handleDirectGoogleOAuth()}
                      className="rounded-md bg-[#18181B] border border-[#3F3F46] px-2.5 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:bg-[#27272A] cursor-pointer"
                    >
                      Direct Google OAuth
                    </button>
                  )}
                  {!isInIframe && authDomainStatus !== 'blocked' ? (
                    <button
                      type="button"
                      onClick={() => void handleGoogleSignIn(true)}
                      className="rounded-md bg-[#18181B] border border-[#3F3F46] px-2.5 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:bg-[#27272A] cursor-pointer"
                    >
                      Use Google Redirect Sign-In
                    </button>
                  ) : isInIframe ? (
                    <a
                      href={typeof window !== 'undefined' ? window.location.href : '/'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-[#18181B] border border-[#3F3F46] px-2.5 py-1.5 text-[11px] font-medium text-[#E5A93B] hover:bg-[#27272A]"
                    >
                      <span>Open in full browser tab</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ) : null}
                  {isGoogleSubmitting && (
                    <button
                      type="button"
                      onClick={() => setIsGoogleSubmitting(false)}
                      className="rounded-md px-2 py-1.5 text-[11px] text-[#71717A] hover:text-[#FAFAFA] cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
