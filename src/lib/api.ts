const SERVER_URL_KEY = 'chat_server_url';

let authTokenInMemory: string | null = null;
let serverBaseUrl: string = (() => {
  try {
    return (localStorage.getItem(SERVER_URL_KEY) || '').replace(/\/+$/, '');
  } catch {
    return '';
  }
})();

export function setAuthToken(token: string | null): void {
  authTokenInMemory = token;
}

export function getAuthToken(): string | null {
  return authTokenInMemory;
}

export function getServerBaseUrl(): string {
  return serverBaseUrl;
}

export function setServerBaseUrl(url: string): void {
  const clean = url.trim().replace(/\/+$/, '');
  serverBaseUrl = clean;
  try {
    if (clean) localStorage.setItem(SERVER_URL_KEY, clean);
    else localStorage.removeItem(SERVER_URL_KEY);
  } catch {
    // ignore
  }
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

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'ChatApp');
  if (authTokenInMemory) {
    headers.set('Authorization', `Bearer ${authTokenInMemory}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(resolveApiUrl(path), {
    ...options,
    headers,
    credentials: 'include',
  });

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
  metadata: { category?: string; durationSec?: number; width?: number; height?: number },
  onProgress?: (pct: number) => void
): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', resolveApiUrl('/api/files/upload'), true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'ChatApp');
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
    if (metadata.category) form.append('category', metadata.category);
    if (metadata.durationSec != null) form.append('durationSec', String(metadata.durationSec));
    if (metadata.width != null) form.append('width', String(metadata.width));
    if (metadata.height != null) form.append('height', String(metadata.height));
    xhr.send(form);
  });
}
