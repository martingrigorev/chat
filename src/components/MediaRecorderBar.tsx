import React, { useEffect, useRef, useState } from 'react';
import { Send, Trash2 } from 'lucide-react';
import { formatDuration } from '../lib/format';

import { t, type Lang } from '../lib/i18n';

interface MediaRecorderBarProps {
  mode: 'voice' | 'video_note';
  lang: Lang;
  onCancel: () => void;
  onRecorded: (blob: Blob, durationSec: number, mimeType: string) => void;
  onError: (message: string) => void;
}

export const MediaRecorderBar: React.FC<MediaRecorderBarProps> = ({
  mode,
  lang,
  onCancel,
  onRecorded,
  onError,
}) => {
  const [elapsed, setElapsed] = useState(0);
  const [ready, setReady] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const startTimeRef = useRef<number>(Date.now());
  const cancelledRef = useRef(false);
  const mimeRef = useRef<string>(mode === 'voice' ? 'audio/webm' : 'video/webm');

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let active = true;

    const start = async () => {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error(t(lang, 'recError'));
        }
        const constraints: MediaStreamConstraints =
          mode === 'voice'
            ? { audio: { echoCancellation: true, noiseSuppression: true } }
            : {
                audio: { echoCancellation: true, noiseSuppression: true },
                video: {
                  width: { ideal: 480 },
                  height: { ideal: 480 },
                  facingMode: 'user',
                },
              };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        if (mode === 'video_note' && previewVideoRef.current) {
          previewVideoRef.current.srcObject = stream;
          await previewVideoRef.current.play().catch(() => {});
        }

        const preferredMimes =
          mode === 'voice'
            ? ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
            : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];

        const chosen = preferredMimes.find(
          (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
        );
        mimeRef.current = chosen ? chosen.split(';')[0] : mode === 'voice' ? 'audio/webm' : 'video/webm';

        const recorder = new MediaRecorder(stream, chosen ? { mimeType: chosen } : undefined);
        recorderRef.current = recorder;
        chunksRef.current = [];
        startTimeRef.current = Date.now();

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          if (cancelledRef.current) return;
          const dur = Math.max(0.5, (Date.now() - startTimeRef.current) / 1000);
          const blob = new Blob(chunksRef.current, { type: mimeRef.current });
          if (blob.size > 0) {
            onRecorded(blob, dur, mimeRef.current);
          } else {
            onError(t(lang, 'recError'));
            onCancel();
          }
        };

        recorder.start(250);
        setReady(true);

        timer = setInterval(() => {
          const sec = (Date.now() - startTimeRef.current) / 1000;
          setElapsed(sec);
          // Limit video notes to 60s and voice to 10 min
          if (mode === 'video_note' && sec >= 60) {
            recorder.stop();
          }
        }, 200);
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? t(lang, 'recError')
            : (err as Error).message || t(lang, 'recError');
        onError(msg);
        onCancel();
      }
    };

    void start();

    return () => {
      active = false;
      if (timer) clearInterval(timer);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelledRef.current = true;
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [mode]);

  const handleCancel = () => {
    cancelledRef.current = true;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    }
    onCancel();
  };

  const handleSend = () => {
    cancelledRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  return (
    <>
      {mode === 'video_note' && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="relative h-[min(78vw,300px)] w-[min(78vw,300px)] overflow-hidden rounded-full border-4 border-white/80 shadow-2xl bg-black">
            <video
              ref={previewVideoRef}
              muted
              playsInline
              className="h-full w-full object-cover -scale-x-100"
            />
          </div>
          <div className="mt-5 flex items-center gap-4">
            <button
              type="button"
              onClick={handleCancel}
              className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
              title={t(lang, 'cancel')}
            >
              <Trash2 className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white font-mono-num">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-rec-pulse" />
              <span>{formatDuration(elapsed)}</span>
              <span className="text-white/50 text-xs">/ 1:00</span>
            </div>
            <button
              type="button"
              disabled={!ready}
              onClick={handleSend}
              className="flex h-12 w-12 items-center justify-center rounded-full text-white transition-transform active:scale-95 disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)' }}
              title={t(lang, 'ok')}
            >
              <Send className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-1 items-center justify-between gap-3 px-2 py-1.5">
        <button
          type="button"
          onClick={handleCancel}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors"
          style={{ color: 'var(--danger)' }}
          title={t(lang, 'cancel')}
        >
          <Trash2 className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0 animate-rec-pulse"
            style={{ backgroundColor: 'var(--danger)' }}
          />
          <span className="text-sm font-semibold font-mono-num" style={{ color: 'var(--text-primary)' }}>
            {formatDuration(elapsed)}
          </span>
          <span className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>
            {mode === 'voice' ? t(lang, 'recordingVoice') : t(lang, 'recordingVideo')}
          </span>
        </div>

        <button
          type="button"
          disabled={!ready}
          onClick={handleSend}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 disabled:opacity-50"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          title={t(lang, 'ok')}
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
    </>
  );
};
