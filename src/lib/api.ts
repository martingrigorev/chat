const SERVER_URL_KEY = 'chat_server_url';
const AUTH_TOKEN_KEY = 'chat_auth_token';

interface CapacitorHttpResponse {
  status: number;
  data: unknown;
  headers: Record<string, string>;
  url: string;
}

interface CapacitorWindow extends Window {
  Capacitor?: {
    isNativePlatform?: () => boolean;
    getPlatform?: () => string;
    nativePromise?: <T = unknown>(pluginName: string, methodName: string, options?: unknown) => Promise<T>;
    Plugins?: {
      CapacitorHttp?: {
        request: (opts: NativeHttpRequestOptions) => Promise<CapacitorHttpResponse>;
      };
    };
  };
}

interface NativeHttpRequestOptions {
  url: string;
  method: string;
  headers?: Record<string, string>;
  data?: unknown;
  responseType?: 'json' | 'text' | 'arraybuffer' | 'blob' | 'document';
  connectTimeout?: number;
  readTimeout?: number;
}

function getNativeHttp(): { request: (opts: NativeHttpRequestOptions) => Promise<CapacitorHttpResponse> } | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as CapacitorWindow).Capacitor;
  const isNative = Boolean(
    cap?.isNativePlatform?.() || (typeof cap?.getPlatform === 'function' && cap.getPlatform() !== 'web')
  );
  if (!isNative || !cap) return null;
  const plugin = cap.Plugins?.CapacitorHttp;
  if (plugin && typeof plugin.request === 'function') {
    return plugin;
  }
  if (typeof cap.nativePromise === 'function') {
    return {
      request: (opts) => cap.nativePromise!<CapacitorHttpResponse>('CapacitorHttp', 'request', opts),
    };
  }
  return null;
}

function formatErrorDetail(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err.slice(0, 180);
  if (err instanceof Error) return (err.message || err.name || '').slice(0, 180);
  if (typeof err === 'object') {
    const e = err as { message?: string; errorMessage?: string; code?: string };
    const text = e.message || e.errorMessage || e.code;
    if (text) return String(text).slice(0, 180);
    try {
      return JSON.stringify(err).slice(0, 180);
    } catch {
      return '';
    }
  }
  return String(err).slice(0, 180);
}

export function normalizeServerUrl(raw: string): string {
  let clean = raw.trim();
  if (!clean) return '';
  clean = clean.replace(/\s+/g, '');
  if (!/^https?:\/\//i.test(clean)) {
    const isLocalHost =
      /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?(\/|$)/i.test(
        clean
      );
    clean = `${isLocalHost ? 'http' : 'https'}://${clean}`;
  }
  clean = clean.replace(/\/+$/, '');
  clean = clean.replace(/\/api$/i, '');
  clean = clean.replace(/\/+$/, '');
  return clean;
}

let serverBaseUrl: string = (() => {
  try {
    return normalizeServerUrl(localStorage.getItem(SERVER_URL_KEY) || '');
  } catch {
    return '';
  }
})();

let authTokenInMemory: string | null = (() => {
  try {
    if (serverBaseUrl) {
      return localStorage.getItem(AUTH_TOKEN_KEY);
    }
    return null;
  } catch {
    return null;
  }
})();

export function setAuthToken(token: string | null): void {
  authTokenInMemory = token;
  try {
    if (token && serverBaseUrl) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
    } else if (!token) {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getAuthToken(): string | null {
  return authTokenInMemory;
}

export function getServerBaseUrl(): string {
  return serverBaseUrl;
}

export function setServerBaseUrl(url: string): string {
  const clean = normalizeServerUrl(url);
  if (clean !== serverBaseUrl) {
    authTokenInMemory = null;
    try {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    } catch {
      // ignore
    }
  }
  serverBaseUrl = clean;
  try {
    if (clean) localStorage.setItem(SERVER_URL_KEY, clean);
    else localStorage.removeItem(SERVER_URL_KEY);
  } catch {
    // ignore
  }
  return clean;
}

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path) || path.startsWith('blob:') || path.startsWith('data:')) {
    return path;
  }
  return serverBaseUrl ? `${serverBaseUrl}${path}` : path;
}

export function getWsUrl(): string {
  if (serverBaseUrl) {
    return serverBaseUrl.replace(/^http/i, 'ws') + '/ws';
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function formatSourceError(source: 'native' | 'web', err: unknown): string {
  const detail = formatErrorDetail(err);
  return detail ? `${source}: ${detail}` : `${source}: unknown`;
}

function buildNetworkErrorMessage(targetUrl: string, detail?: string): string {
  const suffix = detail ? ` [${detail}]` : '';
  return `Нет соединения с сервером (${targetUrl})${suffix}. Проверьте интернет/VPN, SSL-сертификат и доступность домена.`;
}

function parseMaybeJson(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
}

export async function testServerConnection(
  rawUrl: string
): Promise<{ ok: boolean; normalizedUrl: string; error?: string }> {
  const normalizedUrl = normalizeServerUrl(rawUrl);
  const checkUrl = normalizedUrl ? `${normalizedUrl}/api/health` : '/api/health';

  // Use native Android HTTP inside Capacitor APK to bypass WebView CORS/OPTIONS restrictions
  const nativeHttp = normalizedUrl ? getNativeHttp() : null;
  if (nativeHttp) {
    try {
      const res = await nativeHttp.request({
        url: checkUrl,
        method: 'GET',
        headers: { Accept: 'application/json' },
        responseType: 'text',
        connectTimeout: 8000,
        readTimeout: 8000,
      });
      if (res.status < 200 || res.status >= 300) {
        return {
          ok: false,
          normalizedUrl,
          error: `Сервер ответил ошибкой (${res.status})`,
        };
      }
      return { ok: true, normalizedUrl };
    } catch (err) {
      return {
        ok: false,
        normalizedUrl,
        error: buildNetworkErrorMessage(normalizedUrl, formatSourceError('native', err)),
      };
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(checkUrl, {
      method: 'GET',
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!res.ok) {
      return {
        ok: false,
        normalizedUrl,
        error: `Сервер ответил ошибкой (${res.status})`,
      };
    }
    return { ok: true, normalizedUrl };
  } catch (err) {
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    if (isAbort) {
      return {
        ok: false,
        normalizedUrl,
        error: `Таймаут подключения (${normalizedUrl || window.location.origin})`,
      };
    }
    if (normalizedUrl) {
      const probeCtrl = new AbortController();
      const probeTimer = setTimeout(() => probeCtrl.abort(), 5000);
      try {
        await fetch(checkUrl, {
          method: 'GET',
          mode: 'no-cors',
          signal: probeCtrl.signal,
          cache: 'no-store',
        });
        return {
          ok: false,
          normalizedUrl,
          error: `Сервер отвечает, но блокирует CORS. Обновите и перезапустите контейнер на Synology (server.ts).`,
        };
      } catch {
        // Unreachable even without CORS
      } finally {
        clearTimeout(probeTimer);
      }
    }
    return {
      ok: false,
      normalizedUrl,
      error: buildNetworkErrorMessage(
        normalizedUrl || window.location.origin,
        formatSourceError('web', err)
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (authTokenInMemory) {
    headers.set('Authorization', `Bearer ${authTokenInMemory}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const targetUrl = resolveApiUrl(path);

  // Use native Android HTTP inside Capacitor APK for remote non-FormData API calls
  // so login/chats/messages never fail due to WebView CORS/OPTIONS preflight blocking.
  const nativeHttp = serverBaseUrl && !(options.body instanceof FormData) ? getNativeHttp() : null;
  if (nativeHttp) {
    const headerRecord: Record<string, string> = { Accept: 'application/json' };
    headers.forEach((value, key) => {
      headerRecord[key] = value;
    });

    let nativeData: unknown = undefined;
    if (options.body != null && method !== 'GET' && method !== 'HEAD') {
      if (typeof options.body === 'string') {
        const ct = headers.get('Content-Type') || '';
        nativeData = ct.includes('application/json') ? parseMaybeJson(options.body) : options.body;
      } else {
        nativeData = options.body;
      }
    }

    let res: CapacitorHttpResponse;
    try {
      res = await nativeHttp.request({
        url: targetUrl,
        method,
        headers: headerRecord,
        ...(nativeData !== undefined ? { data: nativeData } : {}),
        responseType: 'text',
        connectTimeout: 10000,
        readTimeout: 15000,
      });
    } catch (err) {
      throw new ApiError(
        buildNetworkErrorMessage(serverBaseUrl, formatSourceError('native', err)),
        0
      );
    }

    const data = parseMaybeJson(res.data);
    if (res.status < 200 || res.status >= 300) {
      const message =
        typeof data === 'object' && data && 'error' in data
          ? String((data as { error: string }).error)
          : `Ошибка запроса (${res.status})`;
      throw new ApiError(message, res.status);
    }
    return data as T;
  }

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...options,
      method,
      headers,
      credentials: serverBaseUrl ? 'omit' : 'include',
    });
  } catch (err) {
    if (err instanceof TypeError || /failed to fetch|network/i.test((err as Error)?.message || '')) {
      if (serverBaseUrl) {
        const probeCtrl = new AbortController();
        const probeTimer = setTimeout(() => probeCtrl.abort(), 4000);
        try {
          await fetch(`${serverBaseUrl}/api/health`, {
            method: 'GET',
            mode: 'no-cors',
            signal: probeCtrl.signal,
            cache: 'no-store',
          });
          throw new ApiError(
            `Сервер доступен, но браузер/WebView блокирует ${method}-запрос (CORS/OPTIONS). Обновите контейнер на Synology и пересоберите APK.`,
            0
          );
        } catch (probeErr) {
          if (probeErr instanceof ApiError) throw probeErr;
        } finally {
          clearTimeout(probeTimer);
        }
      }
      throw new ApiError(
        buildNetworkErrorMessage(
          serverBaseUrl || window.location.origin,
          formatSourceError('web', err)
        ),
        0
      );
    }
    throw err;
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    const message =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: string }).error)
        : `Ошибка запроса (${res.status})`;
    throw new ApiError(message, res.status);
  }

  return data as T;
}

const NATIVE_BASE64_UPLOAD_MAX_BYTES = 14 * 1024 * 1024;

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать файл для отправки'));
    reader.readAsDataURL(blob);
  });
}

function uploadFileViaXhr<T = unknown>(
  file: Blob,
  filename: string,
  metadata: {
    category?: string;
    durationSec?: number;
    width?: number;
    height?: number;
    thumbBlob?: Blob;
  },
  onProgress?: (pct: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', resolveApiUrl('/api/files/upload'), true);
    xhr.timeout = 60000;
    xhr.withCredentials = !serverBaseUrl;
    if (authTokenInMemory) {
      xhr.setRequestHeader('Authorization', `Bearer ${authTokenInMemory}`);
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };

    xhr.onload = () => {
      let json: unknown = null;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        // ignore
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(json as T);
      } else {
        const msg =
          json && typeof json === 'object' && 'error' in json
            ? String((json as { error: string }).error)
            : `Ошибка загрузки (${xhr.status})`;
        reject(new ApiError(msg, xhr.status));
      }
    };

    xhr.onerror = () => reject(new ApiError('Нет соединения при загрузке файла [web]', 0));
    xhr.ontimeout = () => reject(new ApiError('Таймаут загрузки файла', 0));

    const form = new FormData();
    form.append('file', file, filename);
    if (metadata.thumbBlob) {
      form.append('thumb', metadata.thumbBlob, 'thumb.jpg');
    }
    if (metadata.category) form.append('category', metadata.category);
    if (metadata.durationSec != null) form.append('durationSec', String(metadata.durationSec));
    if (metadata.width != null) form.append('width', String(metadata.width));
    if (metadata.height != null) form.append('height', String(metadata.height));
    xhr.send(form);
  });
}

export async function uploadFileWithProgress<T = unknown>(
  file: Blob,
  filename: string,
  metadata: {
    category?: string;
    durationSec?: number;
    width?: number;
    height?: number;
    thumbBlob?: Blob;
  },
  onProgress?: (pct: number) => void
): Promise<T> {
  const nativeHttp = serverBaseUrl ? getNativeHttp() : null;

  // On Android APK, upload voice/video/images via native CapacitorHttp JSON base64
  // to bypass WebView CORS/OPTIONS preflight issues that stall uploads in queue.
  if (nativeHttp && file.size <= NATIVE_BASE64_UPLOAD_MAX_BYTES) {
    try {
      onProgress?.(10);
      const dataBase64 = await blobToBase64(file);
      const thumbBase64 = metadata.thumbBlob ? await blobToBase64(metadata.thumbBlob) : undefined;
      onProgress?.(40);

      const headerRecord: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      if (authTokenInMemory) {
        headerRecord.Authorization = `Bearer ${authTokenInMemory}`;
      }

      const res = await nativeHttp.request({
        url: resolveApiUrl('/api/files/upload-base64'),
        method: 'POST',
        headers: headerRecord,
        data: {
          dataBase64,
          ...(thumbBase64 ? { thumbBase64 } : {}),
          fileName: filename,
          mimeType: file.type || 'application/octet-stream',
          category: metadata.category,
          durationSec: metadata.durationSec,
          width: metadata.width,
          height: metadata.height,
        },
        responseType: 'text',
        connectTimeout: 15000,
        readTimeout: 60000,
      });

      const data = parseMaybeJson(res.data);
      if (res.status === 404) {
        // Older server without upload-base64 endpoint: fall back to XHR multipart
        return await uploadFileViaXhr<T>(file, filename, metadata, onProgress);
      }
      if (res.status < 200 || res.status >= 300) {
        const msg =
          typeof data === 'object' && data && 'error' in data
            ? String((data as { error: string }).error)
            : `Ошибка загрузки (${res.status})`;
        throw new ApiError(msg, res.status);
      }
      onProgress?.(100);
      return data as T;
    } catch (err) {
      if (err instanceof ApiError && err.status !== 0) {
        throw err;
      }
      throw new ApiError(
        `Ошибка загрузки файла [${formatSourceError('native', err)}]`,
        0
      );
    }
  }

  return uploadFileViaXhr<T>(file, filename, metadata, onProgress);
}
