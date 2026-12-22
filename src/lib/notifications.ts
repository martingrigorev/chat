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
let audioUnlocked = false;
let lastPlayedAt = 0;
const SOUND_KEY = 'chat_sound_enabled';

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx) {
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    audioCtx = new AC();
  }
  return audioCtx;
}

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

export function isAudioUnlocked(): boolean {
  return audioUnlocked && !!audioCtx && audioCtx.state === 'running';
}

export function unlockNotificationAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => {
        audioUnlocked = ctx.state === 'running';
      }).catch(() => {});
    } else if (ctx.state === 'running') {
      audioUnlocked = true;
    }
    if (!audioUnlocked) {
      // Tiny silent buffer reliably unlocks iOS Safari / mobile WebViews
      const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      if (ctx.state === 'running') {
        audioUnlocked = true;
      }
    }
  } catch {
    // ignore autoplay restriction
  }
}

function renderWaterBloop(ctx: AudioContext): void {
  const now = ctx.currentTime;

  // Soft lowpass filter to keep the bubble pop warm and aquatic
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1850, now);
  filter.Q.setValueAtTime(1.4, now);
  filter.connect(ctx.destination);

  // Main bubble pitch sweep: classic short "бульк" rising cavity resonance
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(240, now);
  osc.frequency.exponentialRampToValueAtTime(620, now + 0.07);
  osc.frequency.exponentialRampToValueAtTime(550, now + 0.115);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.26, now + 0.009);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.125);

  osc.connect(gain);
  gain.connect(filter);
  osc.start(now);
  osc.stop(now + 0.135);

  // Subtle secondary liquid ripple harmonic for realistic droplet body
  const overtone = ctx.createOscillator();
  const overtoneGain = ctx.createGain();
  overtone.type = 'sine';
  overtone.frequency.setValueAtTime(480, now + 0.01);
  overtone.frequency.exponentialRampToValueAtTime(940, now + 0.068);

  overtoneGain.gain.setValueAtTime(0.0001, now + 0.01);
  overtoneGain.gain.linearRampToValueAtTime(0.055, now + 0.02);
  overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.092);

  overtone.connect(overtoneGain);
  overtoneGain.connect(filter);
  overtone.start(now + 0.01);
  overtone.stop(now + 0.1);
}

export function playNotificationSound(options?: { force?: boolean }): void {
  if (!options?.force && !isSoundEnabled()) return;
  const nowMs = Date.now();
  if (!options?.force && nowMs - lastPlayedAt < 90) return;
  lastPlayedAt = nowMs;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          audioUnlocked = ctx.state === 'running';
          renderWaterBloop(ctx);
        })
        .catch(() => {
          // ignore autoplay restriction
        });
      return;
    }
    audioUnlocked = true;
    renderWaterBloop(ctx);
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
