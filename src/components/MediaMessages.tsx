import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { resolveApiUrl } from '../lib/api';
import { formatDuration } from '../lib/format';

// Deterministic faux waveform bars seeded by message/file id (Telegram style)
function buildWaveformBars(seed: string, count = 28): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const norm = ((h >>> 0) % 100) / 100;
    bars.push(0.22 + norm * 0.78);
  }
  return bars;
}

interface VoicePlayerProps {
  src: string;
  seed: string;
  durationHint?: number | null;
  outgoing: boolean;
}

export const VoicePlayer: React.FC<VoicePlayerProps> = ({
  src,
  seed,
  durationHint,
  outgoing,
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationHint || 0);
  const [rate, setRate] = useState(1);
  const bars = useMemo(() => buildWaveformBars(seed, 28), [seed]);
  const url = resolveApiUrl(src);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = rate;
  }, [rate]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
    } else {
      // Pause other playing audio elements
      document.querySelectorAll('audio, video').forEach((el) => {
        if (el !== audio && !(el as HTMLMediaElement).paused) {
          (el as HTMLMediaElement).pause();
        }
      });
      void audio.play().catch(() => {});
    }
  };

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrentTime(audio.currentTime);
  };

  const cycleRate = (e: React.MouseEvent) => {
    e.stopPropagation();
    setRate((r) => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1));
  };

  return (
    <div className="flex items-center gap-2.5 min-w-[210px] max-w-[270px] py-0.5">
      <audio
        ref={audioRef}
        src={url}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
      />
      <button
        type="button"
        onClick={togglePlay}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95"
        style={{
          backgroundColor: 'var(--accent)',
          color: 'var(--text-on-accent)',
        }}
        aria-label={playing ? 'Пауза' : 'Воспроизвести голосовое'}
      >
        {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
      </button>

      <div className="flex-1 min-w-0">
        <div
          onClick={seek}
          className="flex h-7 items-center gap-[2px] cursor-pointer select-none"
          role="slider"
          aria-label="Перемотка"
          aria-valuenow={Math.round(progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          {bars.map((amp, i) => {
            const active = i / bars.length <= progress;
            return (
              <div
                key={i}
                className="flex-1 rounded-full transition-colors"
                style={{
                  height: `${Math.round(amp * 22)}px`,
                  backgroundColor: active
                    ? 'var(--accent)'
                    : outgoing
                      ? 'color-mix(in srgb, var(--accent) 32%, transparent)'
                      : 'color-mix(in srgb, var(--text-muted) 42%, transparent)',
                }}
              />
            );
          })}
        </div>
        <div className="mt-0.5 flex items-center justify-between text-[11px] font-mono-num"
          style={{ color: outgoing ? 'var(--text-time-out)' : 'var(--text-time-in)' }}>
          <span>{playing || currentTime > 0 ? formatDuration(currentTime) : formatDuration(duration)}</span>
          <button
            type="button"
            onClick={cycleRate}
            className="rounded px-1 text-[10px] font-semibold transition-colors hover:opacity-80"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            title="Скорость воспроизведения"
          >
            {rate}x
          </button>
        </div>
      </div>
    </div>
  );
};

function withFirstFrameFragment(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  if (rawUrl.startsWith('blob:') || rawUrl.startsWith('data:') || rawUrl.includes('#')) {
    return rawUrl;
  }
  return `${rawUrl}#t=0.001`;
}

interface VideoNotePlayerProps {
  src: string;
  posterUrl?: string | null;
  durationHint?: number | null;
  uploadProgress?: number;
}

export const VideoNotePlayer: React.FC<VideoNotePlayerProps> = ({
  src,
  posterUrl,
  durationHint,
  uploadProgress,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [remaining, setRemaining] = useState(durationHint || 0);
  const [expanded, setExpanded] = useState(false);
  const url = resolveApiUrl(src);
  const mediaSrc = useMemo(() => withFirstFrameFragment(url), [url]);
  const resolvedPoster = posterUrl ? resolveApiUrl(posterUrl) : undefined;

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      document.querySelectorAll('audio, video').forEach((el) => {
        if (el !== v && !(el as HTMLMediaElement).paused) {
          (el as HTMLMediaElement).pause();
        }
      });
      void v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const size = 212;
  const radius = size / 2 - 4;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <>
      <div className="relative group select-none" style={{ width: size, height: size }}>
        <div
          onClick={togglePlay}
          className="relative h-full w-full overflow-hidden rounded-full cursor-pointer shadow-md"
          style={{ backgroundColor: 'var(--bg-input)' }}
        >
          <video
            ref={videoRef}
            src={mediaSrc}
            poster={resolvedPoster}
            playsInline
            muted={muted}
            preload="auto"
            onPlay={() => {
              setPlaying(true);
              setHasStarted(true);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false);
              setProgress(0);
              setRemaining(durationHint || 0);
            }}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              const d = v.duration;
              if (Number.isFinite(d) && d > 0) setRemaining(d);
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              const d = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : durationHint || 1;
              setProgress(Math.min(1, v.currentTime / d));
              setRemaining(Math.max(0, d - v.currentTime));
            }}
            className="h-full w-full object-cover"
          />

          {/* Crisp first-frame poster stays visible on WebView until video playback starts */}
          {resolvedPoster && !hasStarted && (
            <img
              src={resolvedPoster}
              alt=""
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />
          )}

          {uploadProgress != null && uploadProgress < 100 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
              <div className="rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium font-mono-num text-white backdrop-blur-sm">
                {uploadProgress}%
              </div>
            </div>
          )}
        </div>

        {/* Circular SVG progress ring */}
        <svg
          width={size}
          height={size}
          className="pointer-events-none absolute inset-0 -rotate-90"
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.32)"
            strokeWidth={3}
          />
          {progress > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke="var(--accent)"
              strokeWidth={3.5}
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
            />
          )}
        </svg>

        {/* Bottom duration badge */}
        <div className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white font-mono-num backdrop-blur-sm">
          {formatDuration(remaining)}
        </div>

        {/* Mute & Expand controls */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setMuted((m) => !m);
          }}
          className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
          title={muted ? 'Включить звук' : 'Выключить звук'}
        >
          {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            videoRef.current?.pause();
            setExpanded(true);
          }}
          className="absolute top-2.5 left-2.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/50 text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
          title="Открыть крупнее"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {expanded && (
        <div
          onClick={() => setExpanded(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setExpanded(false)}
            className="absolute right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            style={{ top: 'max(1rem, calc(env(safe-area-inset-top) + 0.5rem))' }}
          >
            <X className="h-5 w-5" />
          </button>
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-[min(82vw,420px)] w-[min(82vw,420px)] overflow-hidden rounded-full shadow-2xl border-2 border-white/20"
            style={{ backgroundColor: 'var(--bg-input)' }}
          >
            <video
              src={url}
              poster={resolvedPoster}
              controls
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      )}
    </>
  );
};

interface VideoMessagePlayerProps {
  src: string;
  posterUrl?: string | null;
  durationHint?: number | null;
  fileName?: string;
  uploadProgress?: number;
}

export const VideoMessagePlayer: React.FC<VideoMessagePlayerProps> = ({
  src,
  posterUrl,
  durationHint,
  fileName,
  uploadProgress,
}) => {
  const [open, setOpen] = useState(false);
  const [duration, setDuration] = useState(durationHint || 0);
  const url = resolveApiUrl(src);
  const mediaSrc = useMemo(() => withFirstFrameFragment(url), [url]);
  const resolvedPoster = posterUrl ? resolveApiUrl(posterUrl) : undefined;

  return (
    <>
      <div
        onClick={() => setOpen(true)}
        className="relative mb-1 overflow-hidden rounded-xl cursor-pointer max-w-[300px] min-w-[180px]"
        style={{ backgroundColor: 'var(--bg-input)' }}
      >
        {resolvedPoster ? (
          <img
            src={resolvedPoster}
            alt={fileName || 'video'}
            loading="lazy"
            decoding="async"
            className="block max-h-[320px] w-full rounded-xl object-cover"
          />
        ) : (
          <video
            src={mediaSrc}
            muted
            playsInline
            preload="metadata"
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
            }}
            className="block max-h-[320px] w-full rounded-xl object-cover"
          />
        )}

        {duration > 0 && (
          <div className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium font-mono-num text-white backdrop-blur-sm">
            {formatDuration(duration)}
          </div>
        )}

        {uploadProgress != null && uploadProgress < 100 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
            <div className="rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium font-mono-num text-white backdrop-blur-sm">
              {uploadProgress}%
            </div>
          </div>
        )}
      </div>

      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/88 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="absolute right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            style={{ top: 'max(1rem, calc(env(safe-area-inset-top) + 0.5rem))' }}
          >
            <X className="h-5 w-5" />
          </button>
          <video
            src={url}
            poster={resolvedPoster}
            controls
            autoPlay
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-[85vh] max-w-[94vw] rounded-xl shadow-2xl"
          />
        </div>
      )}
    </>
  );
};
