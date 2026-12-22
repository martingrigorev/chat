import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export type FileCategory = 'images' | 'voice' | 'video' | 'files' | 'avatars';

export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
export const DB_DIR = path.join(DATA_DIR, 'db');
export const DB_PATH = path.join(DB_DIR, 'chat.sqlite');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const CACHE_DIR = path.join(DATA_DIR, 'cache');
export const TEMP_DIR = path.join(CACHE_DIR, 'temp');
export const THUMBNAILS_DIR = path.join(CACHE_DIR, 'thumbnails');
export const DOWNLOADS_CACHE_DIR = path.join(CACHE_DIR, 'downloads');

const UPLOAD_CATEGORIES: FileCategory[] = ['images', 'voice', 'video', 'files', 'avatars'];

export function ensureStorageStructure(): void {
  const dirs = [
    DATA_DIR,
    DB_DIR,
    UPLOADS_DIR,
    CACHE_DIR,
    TEMP_DIR,
    THUMBNAILS_DIR,
    DOWNLOADS_CACHE_DIR,
    ...UPLOAD_CATEGORIES.map((c) => path.join(UPLOADS_DIR, c)),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function sanitizeExtension(filename: string, mimeType: string): string {
  const rawExt = path.extname(filename || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (rawExt && rawExt.length <= 10 && rawExt.startsWith('.')) {
    return rawExt;
  }
  const map: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'audio/webm': '.webm',
    'audio/ogg': '.ogg',
    'audio/mp4': '.m4a',
    'audio/mp4a-latm': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/aac': '.aac',
    'audio/3gpp': '.3gp',
    'audio/mpeg': '.mp3',
    'audio/wav': '.wav',
    'video/webm': '.webm',
    'video/mp4': '.mp4',
    'video/3gpp': '.3gp',
    'video/quicktime': '.mov',
    'video/x-matroska': '.mkv',
    'application/pdf': '.pdf',
    'application/zip': '.zip',
    'text/plain': '.txt',
  };
  return map[mimeType] || '.bin';
}

export function buildStructuredRelativePath(
  category: FileCategory,
  ext: string,
  userId?: string
): { fileId: string; relPath: string; absPath: string } {
  const fileId = crypto.randomUUID();
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');

  let relDir: string;
  if (category === 'avatars' && userId) {
    const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, '');
    relDir = path.join('uploads', 'avatars', safeUser);
  } else {
    relDir = path.join('uploads', category, year, month);
  }

  const absDir = path.join(DATA_DIR, relDir);
  fs.mkdirSync(absDir, { recursive: true });

  const fileName = `${fileId}${ext}`;
  const relPath = path.join(relDir, fileName).replace(/\\/g, '/');
  const absPath = resolveSafeDataPath(relPath);
  return { fileId, relPath, absPath };
}

export function buildThumbnailRelativePath(
  fileId: string,
  ext = '.jpg'
): { relPath: string; absPath: string } {
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const safeExt = /^\.[a-z0-9]{1,8}$/i.test(ext) ? ext.toLowerCase() : '.jpg';
  const relDir = path.join('cache', 'thumbnails', year, month);
  const absDir = path.join(DATA_DIR, relDir);
  fs.mkdirSync(absDir, { recursive: true });
  const relPath = path.join(relDir, `${fileId}${safeExt}`).replace(/\\/g, '/');
  const absPath = resolveSafeDataPath(relPath);
  return { relPath, absPath };
}

export function resolveSafeDataPath(relPath: string): string {
  const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const resolved = path.resolve(DATA_DIR, normalized);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolved;
}

export function removeStoredFile(relPath: string | null | undefined): void {
  if (!relPath) return;
  try {
    const absPath = resolveSafeDataPath(relPath);
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
  } catch {
    // ignore cleanup error
  }
}

export function getFolderStats(dirPath: string): { count: number; bytes: number } {
  let count = 0;
  let bytes = 0;
  if (!fs.existsSync(dirPath)) return { count, bytes };

  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          count += 1;
        } catch {
          // skip
        }
      }
    }
  }
  return { count, bytes };
}

export function clearTempCache(maxAgeMs = 0): { removed: number; freedBytes: number } {
  let removed = 0;
  let freedBytes = 0;
  if (!fs.existsSync(TEMP_DIR)) return { removed, freedBytes };
  const now = Date.now();
  for (const entry of fs.readdirSync(TEMP_DIR, { withFileTypes: true })) {
    const full = path.join(TEMP_DIR, entry.name);
    if (entry.isFile()) {
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs >= maxAgeMs) {
          freedBytes += st.size;
          fs.unlinkSync(full);
          removed += 1;
        }
      } catch {
        // skip
      }
    }
  }
  return { removed, freedBytes };
}

export function getStorageStats() {
  let dbSizeBytes = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${DB_PATH}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        dbSizeBytes += fs.statSync(p).size;
      } catch {
        // ignore
      }
    }
  }
  const uploads = {
    images: getFolderStats(path.join(UPLOADS_DIR, 'images')),
    voice: getFolderStats(path.join(UPLOADS_DIR, 'voice')),
    video: getFolderStats(path.join(UPLOADS_DIR, 'video')),
    files: getFolderStats(path.join(UPLOADS_DIR, 'files')),
    avatars: getFolderStats(path.join(UPLOADS_DIR, 'avatars')),
  };
  const cache = {
    thumbnails: getFolderStats(THUMBNAILS_DIR),
    temp: getFolderStats(TEMP_DIR),
    downloads: getFolderStats(DOWNLOADS_CACHE_DIR),
  };
  const totalBytes =
    dbSizeBytes +
    Object.values(uploads).reduce((a, b) => a + b.bytes, 0) +
    Object.values(cache).reduce((a, b) => a + b.bytes, 0);

  return {
    dataDir: DATA_DIR,
    dbSizeBytes,
    uploads,
    cache,
    totalBytes,
  };
}
