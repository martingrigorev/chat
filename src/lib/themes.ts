import type { ThemeId } from '../../shared/types';

export interface ThemeMeta {
  id: ThemeId;
  name: string;
  swatchBg: string;
  swatchAccent: string;
  swatchBubble: string;
  themeColor: string;
  isDark: boolean;
}

export const THEMES: ThemeMeta[] = [
  {
    id: 'light',
    name: 'Светлая',
    swatchBg: '#d8e6f5',
    swatchAccent: '#3390ec',
    swatchBubble: '#eeffde',
    themeColor: '#3390ec',
    isDark: false,
  },
  {
    id: 'capuccino',
    name: 'Capuccino',
    swatchBg: '#eee2d3',
    swatchAccent: '#9c6644',
    swatchBubble: '#f3e0c8',
    themeColor: '#e8d8c4',
    isDark: false,
  },
  {
    id: 'dark',
    name: 'Тёмная',
    swatchBg: '#0e1621',
    swatchAccent: '#5288c1',
    swatchBubble: '#2b5278',
    themeColor: '#17212b',
    isDark: true,
  },
  {
    id: 'coffee',
    name: 'Coffee',
    swatchBg: '#18120e',
    swatchAccent: '#c68b59',
    swatchBubble: '#4d3525',
    themeColor: '#231b16',
    isDark: true,
  },
  {
    id: 'dracula',
    name: 'Dracula',
    swatchBg: '#1e1f29',
    swatchAccent: '#bd93f9',
    swatchBubble: '#44475a',
    themeColor: '#282a36',
    isDark: true,
  },
  {
    id: 'monokai',
    name: 'Monokai',
    swatchBg: '#1d1e19',
    swatchAccent: '#a6e22e',
    swatchBubble: '#454738',
    themeColor: '#272822',
    isDark: true,
  },
  {
    id: 'nord',
    name: 'Nord',
    swatchBg: '#242933',
    swatchAccent: '#88c0d0',
    swatchBubble: '#434c5e',
    themeColor: '#2e3440',
    isDark: true,
  },
  {
    id: 'midnight',
    name: 'Midnight',
    swatchBg: '#05080d',
    swatchAccent: '#58a6ff',
    swatchBubble: '#1b385c',
    themeColor: '#0d1117',
    isDark: true,
  },
];

const THEME_STORAGE_KEY = 'chat_theme_id';

export function getSavedTheme(): ThemeId {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY) as ThemeId | null;
    if (val && THEMES.some((t) => t.id === val)) return val;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

export function applyTheme(themeId: ThemeId): void {
  const meta = THEMES.find((t) => t.id === themeId) || THEMES[0];
  document.documentElement.setAttribute('data-theme', meta.id);
  document.documentElement.classList.toggle('dark', meta.isDark);
  const metaEl = document.querySelector('meta[name="theme-color"]');
  if (metaEl) metaEl.setAttribute('content', meta.themeColor);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, meta.id);
  } catch {
    // ignore
  }
}
