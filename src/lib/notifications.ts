declare global {
  interface Window {
    chatDesktop?: {
      isDesktop: boolean;
      notify: (payload: { title: string; body: string; chatId?: string }) => void;
      setBadge: (count: number) => void;
      getServerUrl?: () => Promise<string>;
      setServerUrl?: (url: string) => Promise<void>;
    };
    chatAndroid?: {
      notify?: (title: string, body: string, chatId?: string) => void;
      setBadge?: (count: number) => void;
    };
  }
}

let audioCtx: AudioContext | null = null;
const SOUND_KEY = 'chat_sound_enabled';

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}

export function playNotificationSound(): void {
  if (!isSoundEnabled()) return;
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch {
    // ignore autoplay restriction
  }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function updateUnreadBadge(count: number): void {
  if (typeof document !== 'undefined') {
    document.title = count > 0 ? `(${count}) Chat` : 'Chat';
  }
  try {
    window.chatDesktop?.setBadge(count);
    window.chatAndroid?.setBadge?.(count);
    if ('setAppBadge' in navigator && typeof (navigator as Navigator & { setAppBadge?: (n: number) => Promise<void> }).setAppBadge === 'function') {
      if (count > 0) {
        void (navigator as Navigator & { setAppBadge: (n: number) => Promise<void> }).setAppBadge(count);
      } else {
        void (navigator as Navigator & { clearAppBadge: () => Promise<void> }).clearAppBadge();
      }
    }
  } catch {
    // ignore
  }
}

export function sendSystemNotification(
  title: string,
  body: string,
  chatId: string,
  onClick?: (chatId: string) => void
): void {
  // 1. Windows Electron native toast notification
  if (window.chatDesktop?.isDesktop) {
    window.chatDesktop.notify({ title, body, chatId });
    return;
  }
  // 2. Android WebView/Capacitor native notification bridge
  if (window.chatAndroid?.notify) {
    window.chatAndroid.notify(title, body, chatId);
    return;
  }
  // 3. Browser / PWA Notification API
  if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: `chat-${chatId}`,
      });
      n.onclick = () => {
        window.focus();
        onClick?.(chatId);
        n.close();
      };
    } catch {
      // ignore if restricted inside iframe or service worker context
    }
  }
}
