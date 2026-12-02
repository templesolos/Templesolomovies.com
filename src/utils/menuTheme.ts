export type MenuThemeMode = 'dark' | 'light';

export const MENU_THEME_STORAGE_KEY = 'tsm_menu_theme_v1';
export const MENU_THEME_EVENT = 'temple-menu-theme-change';

export function loadMenuTheme(): MenuThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const raw = window.localStorage.getItem(MENU_THEME_STORAGE_KEY);
    return raw === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveMenuTheme(mode: MenuThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MENU_THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
  window.dispatchEvent(new CustomEvent<MenuThemeMode>(MENU_THEME_EVENT, { detail: mode }));
}
