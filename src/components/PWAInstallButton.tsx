import React, { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { t, type Lang } from '../lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);
    setIsIOS(/iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase()));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: Boolean(deferredPrompt), isInstalled, isIOS, install };
}

export const PWAInstallButton: React.FC<{ lang: Lang; fullWidth?: boolean }> = ({
  lang,
  fullWidth = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || window.chatDesktop?.isDesktop) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium ${
          fullWidth ? 'w-full' : ''
        }`}
        style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
      >
        <Download className="h-4 w-4" />
        {t(lang, 'installPwa')}
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium ${
            fullWidth ? 'w-full' : ''
          }`}
          style={{
            borderColor: 'var(--border)',
            color: 'var(--text-primary)',
            backgroundColor: 'var(--bg-input)',
          }}
        >
          <Download className="h-4 w-4" />
          {t(lang, 'installIos')}
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
            <div
              className="w-full max-w-xs rounded-2xl border p-5 animate-chat-pop"
              style={{
                backgroundColor: 'var(--bg-modal)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold">{t(lang, 'installIos')}</h3>
                <button type="button" onClick={() => setShowIOSGuide(false)} style={{ color: 'var(--text-secondary)' }}>
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                1. {t(lang, 'iosHint1')}<br />
                2. {t(lang, 'iosHint2')}
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-xl py-2 text-sm font-medium"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
              >
                {t(lang, 'ok')}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
