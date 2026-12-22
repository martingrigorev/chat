import type { Lang } from './i18n';

export type FontFamilyId = 'manrope' | 'rubik' | 'plex' | 'system' | 'mono';
export type FontSizePx = 12 | 14 | 16 | 18 | 20 | 22;
export type UiScalePct = 85 | 95 | 100 | 110 | 120;

export interface AppSettings {
  language: Lang;
  fontFamily: FontFamilyId;
  fontSize: FontSizePx;
  uiScale: UiScalePct;
  enterToSend: boolean;
  compactMode: boolean;
  showWallpaper: boolean;
  showGroupAvatars: boolean;
}

export const FONT_OPTIONS: Array<{ id: FontFamilyId; label: string; css: string }> = [
  { id: 'manrope', label: 'Manrope', css: "'Manrope', system-ui, sans-serif" },
  { id: 'rubik', label: 'Rubik', css: "'Rubik', system-ui, sans-serif" },
  { id: 'plex', label: 'IBM Plex', css: "'IBM Plex Sans', system-ui, sans-serif" },
  { id: 'system', label: 'System', css: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  { id: 'mono', label: 'Mono', css: "'IBM Plex Mono', monospace" },
];

export const FONT_SIZES: FontSizePx[] = [12, 14, 16, 18, 20, 22];
export const UI_SCALES: UiScalePct[] = [85, 95, 100, 110, 120];

// Old 110% (16 * 1.1 = 17.6px) is now the new 100% baseline
const BASE_ROOT_PX = 17.6;

const SETTINGS_KEY = 'chat_app_settings_v1';

const DEFAULT_SETTINGS: AppSettings = {
  language: 'ru',
  fontFamily: 'manrope',
  fontSize: 16,
  uiScale: 100,
  enterToSend: true,
  compactMode: false,
  showWallpaper: true,
  showGroupAvatars: true,
};

function normalizeFontSize(val: unknown): FontSizePx {
  const num = Number(val);
  if (FONT_SIZES.includes(num as FontSizePx)) return num as FontSizePx;
  if (num === 13) return 14;
  if (num === 15) return 16;
  return 16;
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      language: parsed.language === 'en' || parsed.language === 'es' ? parsed.language : 'ru',
      fontFamily: FONT_OPTIONS.some((f) => f.id === parsed.fontFamily)
        ? (parsed.fontFamily as FontFamilyId)
        : 'manrope',
      fontSize: normalizeFontSize(parsed.fontSize),
      uiScale: UI_SCALES.includes(parsed.uiScale as UiScalePct)
        ? (parsed.uiScale as UiScalePct)
        : 100,
      enterToSend: parsed.enterToSend !== false,
      compactMode: Boolean(parsed.compactMode),
      showWallpaper: parsed.showWallpaper !== false,
      showGroupAvatars: parsed.showGroupAvatars !== false,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveAndApplySettings(settings: AppSettings): void {
  const font = FONT_OPTIONS.find((f) => f.id === settings.fontFamily) || FONT_OPTIONS[0];
  const root = document.documentElement;
  const scaleMul = settings.uiScale / 100;
  const fontMul = settings.fontSize / 16;

  // Font family & font size affect the ENTIRE interface uniformly (old 110% = new 100%)
  const rootPx = Math.max(12, Math.min(25, BASE_ROOT_PX * scaleMul * fontMul));
  const msgPx = Math.round(settings.fontSize * scaleMul * 1.05 * 10) / 10;
  const previewPx = Math.max(11, Math.round((msgPx - 2) * 10) / 10);
  const replyPx = Math.max(11, Math.round((msgPx - 3) * 10) / 10);

  root.setAttribute('lang', settings.language);
  root.setAttribute('data-wallpaper', settings.showWallpaper ? 'on' : 'off');
  root.style.setProperty('--chat-font', font.css);
  root.style.setProperty('--chat-font-size', `${msgPx}px`);
  root.style.setProperty('--chat-preview-size', `${previewPx}px`);
  root.style.setProperty('--chat-reply-size', `${replyPx}px`);
  root.style.fontSize = `${rootPx}px`;

  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}
