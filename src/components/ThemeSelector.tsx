import React, { useEffect, useRef, useState } from 'react';
import { Check, Palette } from 'lucide-react';
import type { ThemeId } from '../../shared/types';
import { THEMES } from '../lib/themes';
import { t, type Lang } from '../lib/i18n';

interface ThemeSelectorProps {
  theme: ThemeId;
  onChange: (theme: ThemeId) => void;
  lang: Lang;
  compact?: boolean;
  align?: 'left' | 'right';
}

export const ThemeSelector: React.FC<ThemeSelectorProps> = ({
  theme,
  onChange,
  lang,
  compact = false,
  align = 'right',
}) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = THEMES.find((x) => x.id === theme) || THEMES[0];

  const displayName = (id: ThemeId, fallback: string) => {
    if (id === 'light') return lang === 'en' ? 'Light' : lang === 'es' ? 'Claro' : 'Светлая';
    if (id === 'dark') return lang === 'en' ? 'Dark' : lang === 'es' ? 'Oscuro' : 'Тёмная';
    return fallback;
  };

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 items-center gap-1.5 rounded-xl px-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
        style={{
          color: 'var(--text-primary)',
          backgroundColor: open ? 'var(--bg-hover)' : 'transparent',
        }}
        title={`${t(lang, 'theme')}: ${displayName(current.id, current.name)}`}
        aria-label={t(lang, 'theme')}
      >
        <Palette className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
        {!compact && <span className="hidden sm:inline">{displayName(current.id, current.name)}</span>}
        <span
          className="h-2.5 w-2.5 rounded-full shrink-0 border"
          style={{ backgroundColor: current.swatchAccent, borderColor: 'var(--border)' }}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-50 w-44 rounded-2xl p-1.5 animate-chat-pop border ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
          style={{
            backgroundColor: 'var(--bg-menu)',
            borderColor: 'var(--border)',
            boxShadow: 'var(--shadow-menu)',
          }}
        >
          {THEMES.map((item) => {
            const active = item.id === theme;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onChange(item.id);
                  setOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-sm transition-colors"
                style={{
                  backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                  color: 'var(--text-primary)',
                }}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border"
                    style={{ backgroundColor: item.swatchBg, borderColor: 'var(--border)' }}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: item.swatchAccent }}
                    />
                  </span>
                  <span className="truncate font-medium">{displayName(item.id, item.name)}</span>
                </span>
                {active && <Check className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
