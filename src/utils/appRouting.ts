export type AppMainView =
  | 'home'
  | 'reels'
  | 'chat'
  | 'menu'
  | 'gemini-ai'
  | 'search'
  | 'downloads'
  | 'games'
  | 'enhancer'
  | 'lounge'
  | 'terms'
  | 'disclaimer'
  | 'dmca';

export type MobileNavTab = 'home' | 'reels' | 'chat' | 'search' | 'menu';

const LEGAL_PATHS = new Set([
  '/terms',
  '/terms-of-service',
  '/disclaimer',
  '/dmca',
  '/dmca-policy',
]);

const APP_PATHS = new Set([
  '/reels',
  '/chat',
  '/menu',
  '/gemini-ai',
  '/search',
  '/downloads',
  '/games',
  '/enhancer',
  '/lounge',
]);

const VALID_VIEW_PARAMS = new Set<AppMainView>([
  'reels',
  'chat',
  'menu',
  'gemini-ai',
  'search',
  'downloads',
  'games',
  'enhancer',
  'lounge',
  'terms',
  'disclaimer',
  'dmca',
]);

export function toMobileNavTab(view: AppMainView): MobileNavTab {
  if (view === 'reels') return 'reels';
  if (view === 'chat') return 'chat';
  if (view === 'search') return 'search';
  if (
    view === 'menu' ||
    view === 'gemini-ai' ||
    view === 'downloads' ||
    view === 'games' ||
    view === 'enhancer' ||
    view === 'lounge'
  ) {
    return 'menu';
  }
  return 'home';
}

export function parsePublicOrReelPath(pathnameRaw?: string): {
  publicHandle: string | null;
  reelId: string | null;
} {
  if (typeof window === 'undefined' && pathnameRaw === undefined) {
    return { publicHandle: null, reelId: null };
  }
  const pathname = (pathnameRaw ?? window.location.pathname).replace(/\/+$/, '');
  const atMatch = pathname.match(/^\/@([a-zA-Z0-9_.]{3,20})$/);
  if (atMatch) {
    return { publicHandle: atMatch[1].toLowerCase(), reelId: null };
  }
  const uMatch = pathname.match(/^\/u\/([a-zA-Z0-9_.]{3,20})$/i);
  if (uMatch) {
    return { publicHandle: uMatch[1].toLowerCase(), reelId: null };
  }
  const reelMatch = pathname.match(/^\/reel\/([^/]+)$/i);
  if (reelMatch) {
    try {
      return { publicHandle: null, reelId: decodeURIComponent(reelMatch[1]) };
    } catch {
      return { publicHandle: null, reelId: reelMatch[1] };
    }
  }
  return { publicHandle: null, reelId: null };
}

export function resolveMainViewFromLocation(
  pathnameRaw: string,
  searchRaw = ''
): AppMainView {
  const params = new URLSearchParams(searchRaw);
  const viewParam = params.get('view') as AppMainView | null;
  if (viewParam && VALID_VIEW_PARAMS.has(viewParam)) {
    return viewParam;
  }
  if (params.get('reel') || parsePublicOrReelPath(pathnameRaw).reelId) {
    return 'reels';
  }
  if (params.get('game') || params.get('room')) {
    return 'games';
  }
  const pathname = pathnameRaw.replace(/\/+$/, '').toLowerCase();
  if (pathname === '/reels') return 'reels';
  if (pathname === '/chat') return 'chat';
  if (pathname === '/menu') return 'menu';
  if (pathname === '/gemini-ai') return 'gemini-ai';
  if (pathname === '/search') return 'search';
  if (pathname === '/downloads') return 'downloads';
  if (pathname === '/games') return 'games';
  if (pathname === '/enhancer') return 'enhancer';
  if (pathname === '/lounge') return 'lounge';
  if (pathname === '/terms' || pathname === '/terms-of-service') return 'terms';
  if (pathname === '/disclaimer') return 'disclaimer';
  if (pathname === '/dmca' || pathname === '/dmca-policy') return 'dmca';
  return 'home';
}

export function getInitialMainView(): AppMainView {
  if (typeof window === 'undefined') return 'home';
  return resolveMainViewFromLocation(window.location.pathname, window.location.search);
}

export function syncMainViewInUrl(view: AppMainView): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const parsedRoute = parsePublicOrReelPath(url.pathname);
    if (parsedRoute.publicHandle || parsedRoute.reelId) {
      url.pathname = '/';
    }
    if (view === 'home') {
      url.searchParams.delete('view');
      url.searchParams.delete('reel');
      url.searchParams.delete('game');
      url.searchParams.delete('room');
      if (APP_PATHS.has(url.pathname.toLowerCase()) || LEGAL_PATHS.has(url.pathname.toLowerCase())) {
        url.pathname = '/';
      }
    } else if (view === 'terms' || view === 'disclaimer' || view === 'dmca') {
      url.searchParams.delete('view');
      url.searchParams.delete('game');
      url.searchParams.delete('room');
      url.pathname = `/${view}`;
    } else {
      if (LEGAL_PATHS.has(url.pathname.toLowerCase())) {
        url.pathname = '/';
      }
      if (view !== 'reels') {
        url.searchParams.delete('reel');
      }
      if (view !== 'games') {
        url.searchParams.delete('game');
        url.searchParams.delete('room');
      }
      url.searchParams.set('view', view);
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore history API errors
  }
}
