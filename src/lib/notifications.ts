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
let lastSendPlayedAt = 0;
let incomingWavUrl: string | null = null;
let sendWavUrl: string | null = null;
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

/**
 * Generates a compact 16-bit PCM WAV data URL for a crisp aquatic water-bloop
 * so playback works reliably even when Web Audio AudioContext is suspended.
 */
function buildBloopWavDataUrl(opts: {
  durationSec: number;
  fStart: number;
  fPeak: number;
  fEnd: number;
  amplitude: number;
  overtoneAmp: number;
}): string {
  const sampleRate = 22050;
  const numSamples = Math.max(1, Math.floor(sampleRate * opts.durationSec));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let phase = 0;
  let phase2 = 0;
  const peakTime = opts.durationSec * 0.56;
  const attackTime = 0.008;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const freq =
      t < peakTime
        ? opts.fStart * Math.pow(opts.fPeak / opts.fStart, t / peakTime)
        : opts.fPeak *
          Math.pow(opts.fEnd / opts.fPeak, (t - peakTime) / Math.max(0.001, opts.durationSec - peakTime));

    phase += (2 * Math.PI * freq) / sampleRate;
    phase2 += (2 * Math.PI * (freq * 1.92)) / sampleRate;

    const env =
      t < attackTime
        ? t / attackTime
        : Math.pow(Math.max(0, 1 - (t - attackTime) / (opts.durationSec - attackTime)), 1.9);

    const sample =
      (Math.sin(phase) * opts.amplitude + Math.sin(phase2) * opts.overtoneAmp) * env;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function getIncomingWav(): string | null {
  if (typeof window === 'undefined') return null;
  if (!incomingWavUrl) {
    incomingWavUrl = buildBloopWavDataUrl({
      durationSec: 0.165,
      fStart: 260,
      fPeak: 700,
      fEnd: 560,
      amplitude: 0.62,
      overtoneAmp: 0.16,
    });
  }
  return incomingWavUrl;
}

function getSendWav(): string | null {
  if (typeof window === 'undefined') return null;
  if (!sendWavUrl) {
    sendWavUrl = buildBloopWavDataUrl({
      durationSec: 0.09,
      fStart: 360,
      fPeak: 760,
      fEnd: 680,
      amplitude: 0.28,
      overtoneAmp: 0.07,
    });
  }
  return sendWavUrl;
}

function playWavFallback(url: string | null, volume: number): void {
  if (!url || typeof Audio === 'undefined') return;
  try {
    const audio = new Audio(url);
    audio.volume = Math.max(0, Math.min(1, volume));
    void audio.play().catch(() => {
      // ignore autoplay restriction
    });
  } catch {
    // ignore
  }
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
      void ctx
        .resume()
        .then(() => {
          audioUnlocked = ctx.state === 'running';
        })
        .catch(() => {});
    } else if (ctx.state === 'running') {
      audioUnlocked = true;
    }
    if (!audioUnlocked) {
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

function renderWaterBloop(
  ctx: AudioContext,
  opts: { fStart: number; fPeak: number; fEnd: number; duration: number; gain: number; overtone: number }
): void {
  const now = ctx.currentTime;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2600, now);
  filter.Q.setValueAtTime(1.2, now);
  filter.connect(ctx.destination);

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(opts.fStart, now);
  osc.frequency.exponentialRampToValueAtTime(opts.fPeak, now + opts.duration * 0.56);
  osc.frequency.exponentialRampToValueAtTime(opts.fEnd, now + opts.duration * 0.92);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(opts.gain, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(gain);
  gain.connect(filter);
  osc.start(now);
  osc.stop(now + opts.duration + 0.015);

  const overtone = ctx.createOscillator();
  const overtoneGain = ctx.createGain();
  overtone.type = 'sine';
  overtone.frequency.setValueAtTime(opts.fStart * 1.92, now + 0.008);
  overtone.frequency.exponentialRampToValueAtTime(opts.fPeak * 1.48, now + opts.duration * 0.54);

  overtoneGain.gain.setValueAtTime(0.0001, now + 0.008);
  overtoneGain.gain.linearRampToValueAtTime(opts.overtone, now + 0.018);
  overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration * 0.78);

  overtone.connect(overtoneGain);
  overtoneGain.connect(filter);
  overtone.start(now + 0.008);
  overtone.stop(now + opts.duration * 0.85);
}

/**
 * Plays the crisp incoming water-bloop sound across all unmuted chats.
 * Falls back to an in-memory PCM WAV <audio> element if Web Audio is suspended.
 */
export function playNotificationSound(options?: { force?: boolean }): void {
  if (!options?.force && !isSoundEnabled()) return;
  const nowMs = Date.now();
  if (!options?.force && nowMs - lastPlayedAt < 90) return;
  lastPlayedAt = nowMs;

  const bloopOpts = {
    fStart: 260,
    fPeak: 700,
    fEnd: 560,
    duration: 0.165,
    gain: 0.58,
    overtone: 0.14,
  };

  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'running') {
      audioUnlocked = true;
      renderWaterBloop(ctx, bloopOpts);
      return;
    }
    if (ctx && ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === 'running') {
            audioUnlocked = true;
            renderWaterBloop(ctx, bloopOpts);
          } else {
            playWavFallback(getIncomingWav(), 0.9);
          }
        })
        .catch(() => {
          playWavFallback(getIncomingWav(), 0.9);
        });
      return;
    }
  } catch {
    // fallback to HTMLAudioElement below
  }

  playWavFallback(getIncomingWav(), 0.9);
}

/**
 * Plays a softer, shorter water pop when the user sends a message.
 */
export function playSendSound(): void {
  if (!isSoundEnabled()) return;
  const nowMs = Date.now();
  if (nowMs - lastSendPlayedAt < 80) return;
  lastSendPlayedAt = nowMs;

  const popOpts = {
    fStart: 360,
    fPeak: 760,
    fEnd: 680,
    duration: 0.09,
    gain: 0.24,
    overtone: 0.06,
  };

  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'running') {
      audioUnlocked = true;
      renderWaterBloop(ctx, popOpts);
      return;
    }
  } catch {
    // fallback below
  }

  playWavFallback(getSendWav(), 0.65);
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
  if (window.chatDesktop?.isDesktop) {
    window.chatDesktop.notify({ title, body, chatId });
    return;
  }
  if (window.chatAndroid?.notify) {
    window.chatAndroid.notify(title, body, chatId);
    return;
  }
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
