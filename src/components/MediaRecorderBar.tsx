import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Lock, Mic, Send, Trash2, Video } from 'lucide-react';
import { formatDuration } from '../lib/format';
import { captureLiveVideoFrame, type VideoFramePreview } from '../lib/imagePrep';
import { t, type Lang } from '../lib/i18n';

export interface MediaRecorderControl {
  stopAndSend: () => void;
  cancel: () => void;
}

interface MediaRecorderBarProps {
  mode: 'voice' | 'video_note';
  lang: Lang;
  locked?: boolean;
  slideCancelOffset?: number;
  slideLockOffset?: number;
  controlRef?: React.MutableRefObject<MediaRecorderControl | null>;
  onCancel: () => void;
  onRecorded: (
    blob: Blob,
    durationSec: number,
    mimeType: string,
    thumbBlob?: Blob,
    previewDataUrl?: string
  ) => void;
  onError: (message: string) => void;
}

export const MediaRecorderBar: React.FC<MediaRecorderBarProps> = ({
  mode,
  lang,
  locked = true,
  slideCancelOffset = 0,
  slideLockOffset = 0,
  controlRef,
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
  const pendingActionRef = useRef<'none' | 'send' | 'cancel'>('none');
  const firstFrameRef = useRef<VideoFramePreview>({});
  const mimeRef = useRef<string>(mode === 'voice' ? 'audio/webm' : 'video/webm');

  const onCancelRef = useRef(onCancel);
  const onRecordedRef = useRef(onRecorded);
  const onErrorRef = useRef(onError);
  onCancelRef.current = onCancel;
  onRecordedRef.current = onRecorded;
  onErrorRef.current = onError;

  const stopAndSend = () => {
    cancelledRef.current = false;
    const rec = recorderRef.current;
    if (!rec) {
      pendingActionRef.current = 'send';
      return;
    }
    if (rec.state !== 'inactive') {
      if (mode === 'video_note' && !firstFrameRef.current.thumbnailBlob && previewVideoRef.current) {
        void captureLiveVideoFrame(previewVideoRef.current, true, 480).then((frame) => {
          if (frame.thumbnailBlob) firstFrameRef.current = frame;
          if (rec.state !== 'inactive') rec.stop();
        });
      } else {
        rec.stop();
      }
    }
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    const rec = recorderRef.current;
    if (!rec) {
      pendingActionRef.current = 'cancel';
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
      onCancelRef.current();
      return;
    }
    if (rec.state !== 'inactive') {
      rec.stop();
    } else {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    }
    onCancelRef.current();
  };

  if (controlRef) {
    controlRef.current = { stopAndSend, cancel: handleCancel };
  }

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
        if (!active || pendingActionRef.current === 'cancel') {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;

        if (mode === 'video_note' && previewVideoRef.current) {
          const pv = previewVideoRef.current;
          pv.srcObject = stream;
          pv.onloadeddata = () => {
            if (!firstFrameRef.current.thumbnailBlob) {
              void captureLiveVideoFrame(pv, true, 480).then((frame) => {
                if (frame.thumbnailBlob) firstFrameRef.current = frame;
              });
            }
          };
          await pv.play().catch(() => {});
        }

        const preferredMimes =
          mode === 'voice'
            ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
            : ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];

        const chosen = preferredMimes.find(
          (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)
        );
        mimeRef.current = chosen ? chosen.split(';')[0] : mode === 'voice' ? 'audio/webm' : 'video/webm';

        let recorder: MediaRecorder;
        try {
          recorder = new MediaRecorder(stream, chosen ? { mimeType: chosen } : undefined);
        } catch {
          recorder = new MediaRecorder(stream);
        }
        recorderRef.current = recorder;
        if (recorder.mimeType) {
          mimeRef.current = recorder.mimeType.split(';')[0];
        }
        chunksRef.current = [];
        startTimeRef.current = Date.now();

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = () => {
          const finalMime = (recorder.mimeType || mimeRef.current || (mode === 'voice' ? 'audio/webm' : 'video/webm'))
            .split(';')[0]
            .trim()
            .toLowerCase();
          const dur = Math.max(0.5, (Date.now() - startTimeRef.current) / 1000);
          const blob = new Blob(chunksRef.current, { type: finalMime });
          const frame = firstFrameRef.current;
          stream.getTracks().forEach((tr) => tr.stop());
          if (cancelledRef.current) return;
          if (blob.size > 0) {
            onRecordedRef.current(blob, dur, finalMime, frame.thumbnailBlob, frame.previewDataUrl);
          } else {
            onErrorRef.current(t(lang, 'recError'));
            onCancelRef.current();
          }
        };

        recorder.start(250);
        setReady(true);

        if (pendingActionRef.current === 'send') {
          setTimeout(() => {
            if (recorder.state !== 'inactive') recorder.stop();
          }, 350);
          return;
        }

        timer = setInterval(() => {
          const sec = (Date.now() - startTimeRef.current) / 1000;
          setElapsed(sec);
          // Limit video notes to 60s
          if (mode === 'video_note' && sec >= 60 && recorder.state !== 'inactive') {
            recorder.stop();
          }
        }, 150);
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof DOMException && err.name === 'NotAllowedError'
            ? t(lang, 'recError')
            : (err as Error).message || t(lang, 'recError');
        onErrorRef.current(msg);
        onCancelRef.current();
      }
    };

    void start();

    return () => {
      active = false;
      if (controlRef) controlRef.current = null;
      if (timer) clearInterval(timer);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        cancelledRef.current = true;
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, [mode, lang]);

  return (
    <>
      {mode === 'video_note' && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="relative h-[min(78vw,300px)] w-[min(78vw,300px)] overflow-hidden rounded-full border-4 border-white/80 shadow-2xl bg-black">
            <video
              ref={previewVideoRef}
              muted
              playsInline
              onLoadedData={(e) => {
                if (!firstFrameRef.current.thumbnailBlob) {
                  void captureLiveVideoFrame(e.currentTarget, true, 480).then((frame) => {
                    if (frame.thumbnailBlob) firstFrameRef.current = frame;
                  });
                }
              }}
              className="h-full w-full object-cover -scale-x-100"
            />
          </div>
          <div className="mt-5 flex items-center gap-4">
            {locked && (
              <button
                type="button"
                onClick={handleCancel}
                className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
                title={t(lang, 'cancel')}
              >
                <Trash2 className="h-5 w-5" />
              </button>
            )}
            <div className="flex items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-sm font-medium text-white font-mono-num">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-rec-pulse" />
              <span>{formatDuration(elapsed)}</span>
              <span className="text-white/50 text-xs">/ 1:00</span>
            </div>
            {locked && (
              <button
                type="button"
                disabled={!ready}
                onClick={stopAndSend}
                className="flex h-12 w-12 items-center justify-center rounded-full text-white transition-transform active:scale-95 disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)' }}
                title={t(lang, 'ok')}
              >
                <Send className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="relative flex flex-1 items-center justify-between gap-2 px-2 py-1 min-h-[40px] select-none">
        {locked ? (
          <>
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
              onClick={stopAndSend}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
              title={t(lang, 'ok')}
            >
              <Send className="h-4.5 w-4.5" />
            </button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="h-2.5 w-2.5 rounded-full shrink-0 animate-rec-pulse"
                style={{ backgroundColor: 'var(--danger)' }}
              />
              <span className="text-sm font-semibold font-mono-num" style={{ color: 'var(--text-primary)' }}>
                {formatDuration(elapsed)}
              </span>
            </div>

            <div
              className="flex items-center gap-1 text-xs transition-opacity"
              style={{
                color: slideCancelOffset > 45 ? 'var(--danger)' : 'var(--text-secondary)',
                transform: `translateX(${-Math.min(slideCancelOffset * 0.4, 36)}px)`,
              }}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span className="truncate">
                {lang === 'ru' ? 'Влево — отмена' : lang === 'es' ? 'Izq. — cancelar' : 'Slide to cancel'}
              </span>
            </div>

            <div className="relative flex h-10 w-10 shrink-0 items-center justify-center">
              <div
                className="pointer-events-none absolute -top-14 flex flex-col items-center gap-1 rounded-full border px-2 py-1.5 shadow-md"
                style={{
                  backgroundColor: 'var(--bg-modal)',
                  borderColor: 'var(--border)',
                  color: slideLockOffset > 40 ? 'var(--accent)' : 'var(--text-secondary)',
                  transform: `translateY(${-Math.min(slideLockOffset * 0.35, 22)}px)`,
                }}
              >
                <Lock className="h-3.5 w-3.5" />
              </div>
              <div
                className="flex h-12 w-12 items-center justify-center rounded-full shadow-lg"
                style={{
                  backgroundColor: slideCancelOffset > 45 ? 'var(--danger)' : 'var(--accent)',
                  color: 'var(--text-on-accent)',
                  transform: `scale(1.12) translate(${-Math.min(slideCancelOffset * 0.25, 20)}px, ${-Math.min(slideLockOffset * 0.2, 16)}px)`,
                }}
              >
                {mode === 'voice' ? <Mic className="h-5 w-5" /> : <Video className="h-5 w-5" />}
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};
