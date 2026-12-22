import type { ChatDTO, MessageDTO } from '../../shared/types';

const DB_NAME = 'chat_cache_v1';
const DB_VERSION = 1;

function openCacheDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
        if (!db.objectStoreNames.contains('outbox')) {
          db.createObjectStore('outbox', { keyPath: 'clientId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
export function getIDB(): Promise<IDBDatabase | null> {
  if (!dbPromise) dbPromise = openCacheDB();
  return dbPromise;
}

async function kvSet<T>(key: string, value: T): Promise<void> {
  const db = await getIDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function kvGet<T>(key: string): Promise<T | null> {
  const db = await getIDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheChats(userId: string, chats: ChatDTO[]): Promise<void> {
  await kvSet(`chats:${userId}`, chats);
}

export async function getCachedChats(userId: string): Promise<ChatDTO[] | null> {
  return kvGet<ChatDTO[]>(`chats:${userId}`);
}

export async function cacheMessages(chatId: string, messages: MessageDTO[]): Promise<void> {
  // Store only last 100 confirmed server messages for instant load speed
  const clean = messages.filter((m) => m.id > 0).slice(-100);
  await kvSet(`msgs:${chatId}`, clean);
}

export async function getCachedMessages(chatId: string): Promise<MessageDTO[] | null> {
  return kvGet<MessageDTO[]>(`msgs:${chatId}`);
}

export async function clearCachedChat(chatId: string): Promise<void> {
  await kvSet(`msgs:${chatId}`, []);
}
