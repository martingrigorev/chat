const SERVER_URL_KEY = 'chat_server_url';
const AUTH_TOKEN_KEY = 'chat_auth_token';

export function normalizeServerUrl(raw: string): string {
  let clean = raw.trim();
  if (!clean) return '';
  // Remove whitespace inside URL and trailing slashes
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
    // Restore persisted Bearer token when connecting to a remote server (e.g. Android APK)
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

function buildNetworkErrorMessage(targetUrl: string): string {
  return `Нет соединения с сервером (${targetUrl}). Проверьте интернет/VPN, SSL-сертификат и доступность домена.`;
}

export async function testServerConnection(
  rawUrl: string
): Promise<{ ok: boolean; normalizedUrl: string; error?: string }> {
  const normalizedUrl = normalizeServerUrl(rawUrl);
  const checkUrl = normalizedUrl ? `${normalizedUrl}/api/health` : '/api/health';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    // Simple CORS request (no custom headers, no cookies) so reverse proxies don't block OPTIONS preflight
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
    // Probe reachability without CORS to distinguish CORS/outdated server vs unreachable host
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
      error: buildNetworkErrorMessage(normalizedUrl || window.location.origin),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (authTokenInMemory) {
    headers.set('Authorization', `Bearer ${authTokenInMemory}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const targetUrl = resolveApiUrl(path);
  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...options,
      headers,
      // Remote APK/desktop clients authenticate via persisted Bearer token (avoids credentialed CORS blocks)
      credentials: serverBaseUrl ? 'omit' : 'include',
    });
  } catch (err) {
    if (err instanceof TypeError || /failed to fetch|network/i.test((err as Error)?.message || '')) {
      throw new ApiError(buildNetworkErrorMessage(serverBaseUrl || window.location.origin), 0);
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

export function uploadFileWithProgress<T = unknown>(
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

    xhr.onerror = () => reject(new ApiError('Нет соединения с сервером', 0));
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
