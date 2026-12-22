export interface PreparedImage {
  optimizedBlob: Blob;
  thumbnailBlob?: Blob;
  previewDataUrl?: string;
  width?: number;
  height?: number;
  fileName: string;
  mimeType: string;
}

const THUMB_MAX_SIDE = 480;
const THUMB_QUALITY = 0.72;
const FULL_MAX_SIDE = 1600;
const FULL_QUALITY = 0.84;
const REENCODE_MIN_BYTES = 450 * 1024;

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image'));
    };
    img.src = url;
  });
}

function fitDimensions(
  srcW: number,
  srcH: number,
  maxSide: number
): { width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxSide) {
    return { width: srcW, height: srcH };
  }
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

function replaceExt(name: string, ext: string): string {
  const base = name.replace(/\.[^/.]+$/, '') || 'image';
  return `${base}${ext}`;
}

export async function prepareImageForUpload(file: File): Promise<PreparedImage> {
  const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);

  if (isSvg) {
    return {
      optimizedBlob: file,
      fileName: file.name,
      mimeType: file.type || 'image/svg+xml',
    };
  }

  let img: HTMLImageElement;
  try {
    img = await loadImageElement(file);
  } catch {
    return {
      optimizedBlob: file,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
    };
  }

  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;
  if (!origW || !origH) {
    return {
      optimizedBlob: file,
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
    };
  }

  // Always build a lightweight JPEG thumbnail (even for animated GIFs so feed stays fast)
  let thumbnailBlob: Blob | undefined;
  let previewDataUrl: string | undefined;
  try {
    const thumbSize = fitDimensions(origW, origH, THUMB_MAX_SIDE);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbSize.width;
    thumbCanvas.height = thumbSize.height;
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.fillStyle = '#ffffff';
      tCtx.fillRect(0, 0, thumbSize.width, thumbSize.height);
      tCtx.drawImage(img, 0, 0, thumbSize.width, thumbSize.height);
      const blob = await canvasToBlob(thumbCanvas, 'image/jpeg', THUMB_QUALITY);
      if (blob && blob.size > 0) {
        thumbnailBlob = blob;
        try {
          previewDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // fallback gracefully without thumbnail
  }

  // Preserve animated GIFs untouched
  if (isGif) {
    return {
      optimizedBlob: file,
      thumbnailBlob,
      previewDataUrl,
      width: origW,
      height: origH,
      fileName: file.name,
      mimeType: file.type || 'image/gif',
    };
  }

  // Re-encode full image only if larger than target max side or heavy (> 450 KB)
  const needsResize = Math.max(origW, origH) > FULL_MAX_SIDE;
  const needsCompress = file.size > REENCODE_MIN_BYTES;

  if (!needsResize && !needsCompress) {
    return {
      optimizedBlob: file,
      thumbnailBlob,
      previewDataUrl,
      width: origW,
      height: origH,
      fileName: file.name,
      mimeType: file.type || 'image/jpeg',
    };
  }

  const fullSize = fitDimensions(origW, origH, FULL_MAX_SIDE);
  try {
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = fullSize.width;
    fullCanvas.height = fullSize.height;
    const fCtx = fullCanvas.getContext('2d');
    if (!fCtx) {
      throw new Error('No 2d context');
    }

    const keepPng = file.type === 'image/png' && file.size < 1.2 * 1024 * 1024 && !needsResize;
    const targetMime = keepPng ? 'image/png' : 'image/jpeg';
    if (targetMime === 'image/jpeg') {
      fCtx.fillStyle = '#ffffff';
      fCtx.fillRect(0, 0, fullSize.width, fullSize.height);
    }
    fCtx.drawImage(img, 0, 0, fullSize.width, fullSize.height);

    const compressed = await canvasToBlob(fullCanvas, targetMime, FULL_QUALITY);
    if (compressed && (compressed.size < file.size || needsResize)) {
      return {
        optimizedBlob: compressed,
        thumbnailBlob,
        previewDataUrl,
        width: fullSize.width,
        height: fullSize.height,
        fileName: targetMime === 'image/jpeg' ? replaceExt(file.name, '.jpg') : file.name,
        mimeType: targetMime,
      };
    }
  } catch {
    // fallback to original file
  }

  return {
    optimizedBlob: file,
    thumbnailBlob,
    previewDataUrl,
    width: origW,
    height: origH,
    fileName: file.name,
    mimeType: file.type || 'image/jpeg',
  };
}

export interface VideoFramePreview {
  thumbnailBlob?: Blob;
  previewDataUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
}

export async function captureLiveVideoFrame(
  video: HTMLVideoElement,
  mirror = false,
  maxSide = 480
): Promise<VideoFramePreview> {
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  if (!srcW || !srcH) return {};

  const size = fitDimensions(srcW, srcH, maxSide);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { width: srcW, height: srcH };

    if (mirror) {
      ctx.translate(size.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, size.width, size.height);

    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.78);
    let previewDataUrl: string | undefined;
    try {
      previewDataUrl = canvas.toDataURL('image/jpeg', 0.72);
    } catch {
      // ignore
    }
    return {
      thumbnailBlob: blob && blob.size > 0 ? blob : undefined,
      previewDataUrl,
      width: srcW,
      height: srcH,
    };
  } catch {
    return { width: srcW, height: srcH };
  }
}

export function extractVideoFirstFrame(file: Blob, maxSide = 480): Promise<VideoFramePreview> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    let done = false;

    const finish = (res: VideoFramePreview) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // ignore
      }
      URL.revokeObjectURL(url);
      resolve(res);
    };

    const timer = setTimeout(() => finish({}), 3000);

    const grab = async () => {
      const frame = await captureLiveVideoFrame(video, false, maxSide);
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
      finish({ ...frame, durationSec: dur });
    };

    video.onerror = () => finish({});
    video.onloadeddata = () => {
      const targetTime =
        Number.isFinite(video.duration) && video.duration > 0.2 ? Math.min(0.08, video.duration / 4) : 0;
      if (targetTime > 0 && video.currentTime < targetTime) {
        video.onseeked = () => void grab();
        try {
          video.currentTime = targetTime;
          return;
        } catch {
          // fallback to current frame
        }
      }
      void grab();
    };
    video.src = url;
  });
}
