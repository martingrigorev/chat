import type { MessageDTO, MessageType, UserDTO } from '../../shared/types';
import { apiFetch, uploadFileWithProgress } from './api';
import { getIDB } from './cache';

export interface OutboxItem {
  clientId: string;
  chatId: string;
  type: MessageType;
  text: string;
  replyToId: number | null;
  fileBlob?: Blob;
  thumbBlob?: Blob;
  previewDataUrl?: string;
  fileName?: string;
  fileCategory?: 'images' | 'voice' | 'video' | 'files';
  fileMimeType?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  createdAt: number;
  attempts: number;
  lastError?: string;
}

type QueueCallbacks = {
  onStatusChange: (clientId: string, chatId: string, patch: Partial<MessageDTO>) => void;
  onConfirmed: (clientId: string, chatId: string, serverMessage: MessageDTO) => void;
  onQueueCountChange?: (count: number) => void;
};

const memoryOutbox = new Map<string, OutboxItem>();
let activeCallbacks: QueueCallbacks | null = null;
let flushing = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

async function persistItem(item: OutboxItem): Promise<void> {
  memoryOutbox.set(item.clientId, item);
  const db = await getIDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function removeItem(clientId: string): Promise<void> {
  memoryOutbox.delete(clientId);
  const db = await getIDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('outbox', 'readwrite');
      tx.objectStore('outbox').delete(clientId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadPersistedOutbox(): Promise<OutboxItem[]> {
  const db = await getIDB();
  if (!db) return Array.from(memoryOutbox.values()).sort((a, b) => a.createdAt - b.createdAt);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction('outbox', 'readonly');
      const req = tx.objectStore('outbox').getAll();
      req.onsuccess = () => {
        const items = (req.result as OutboxItem[]) || [];
        for (const it of items) memoryOutbox.set(it.clientId, it);
        resolve(items.sort((a, b) => a.createdAt - b.createdAt));
      };
      req.onerror = () => resolve(Array.from(memoryOutbox.values()));
    } catch {
      resolve(Array.from(memoryOutbox.values()));
    }
  });
}

export function attachQueueCallbacks(cb: QueueCallbacks | null): void {
  activeCallbacks = cb;
  if (cb) {
    cb.onQueueCountChange?.(memoryOutbox.size);
  }
}

export function makeOptimisticMessage(item: OutboxItem, me: UserDTO, replyTo: MessageDTO['replyTo'] = null): MessageDTO {
  const isVideoFile =
    item.type === 'video_note' ||
    item.fileCategory === 'video' ||
    Boolean(item.fileMimeType?.startsWith('video/'));
  const localPreviewUrl =
    item.type === 'image' && item.previewDataUrl
      ? item.previewDataUrl
      : item.fileBlob && (item.type === 'image' || item.type === 'voice' || isVideoFile)
        ? URL.createObjectURL(item.fileBlob)
        : undefined;
  const thumbPreviewUrl =
    item.type === 'image'
      ? localPreviewUrl || null
      : isVideoFile && item.previewDataUrl
        ? item.previewDataUrl
        : null;

  return {
    id: -Math.abs(item.createdAt % 1_000_000_000) - Math.floor(Math.random() * 1000),
    clientId: item.clientId,
    chatId: item.chatId,
    senderId: me.id,
    senderName: me.displayName,
    senderRole: me.role,
    senderAvatarColor: me.avatarColor,
    senderAvatarUrl: me.avatarUrl,
    type: item.type,
    text: item.text,
    replyToId: item.replyToId,
    replyTo,
    file: item.fileBlob
      ? {
          id: `local-${item.clientId}`,
          category: item.fileCategory || 'files',
          originalName: item.fileName || 'file',
          mimeType: item.fileMimeType || item.fileBlob.type || 'application/octet-stream',
          sizeBytes: item.fileBlob.size,
          durationSec: item.durationSec ?? null,
          width: item.width ?? null,
          height: item.height ?? null,
          url: localPreviewUrl || '',
          thumbUrl: thumbPreviewUrl,
        }
      : null,
    reactions: [],
    createdAt: item.createdAt,
    editedAt: null,
    status: navigator.onLine ? 'sending' : 'queued',
    localPreviewUrl,
    uploadProgress: item.fileBlob ? 0 : undefined,
  };
}

export async function enqueueMessage(item: OutboxItem): Promise<void> {
  await persistItem(item);
  activeCallbacks?.onQueueCountChange?.(memoryOutbox.size);
  void flushSendQueue();
}

export async function retryQueuedMessage(clientId: string): Promise<void> {
  const item = memoryOutbox.get(clientId);
  if (!item) return;
  item.attempts = 0;
  item.lastError = undefined;
  await persistItem(item);
  activeCallbacks?.onStatusChange(clientId, item.chatId, { status: 'queued', error: undefined });
  void flushSendQueue();
}

export async function cancelQueuedMessage(clientId: string): Promise<void> {
  await removeItem(clientId);
  activeCallbacks?.onQueueCountChange?.(memoryOutbox.size);
}

export async function flushSendQueue(): Promise<void> {
  if (flushing) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const items = Array.from(memoryOutbox.values()).sort((a, b) => a.createdAt - b.createdAt);
  if (items.length === 0) return;

  flushing = true;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  let hasRetryableFailure = false;
  let minDelay = 1500;

  try {
    for (const item of items) {
      if (!memoryOutbox.has(item.clientId)) continue;
      if (item.attempts >= 5) continue;

      activeCallbacks?.onStatusChange(item.clientId, item.chatId, {
        status: 'sending',
        error: undefined,
      });

      try {
        let fileId: string | undefined;
        if (item.fileBlob) {
          const uploadRes = await uploadFileWithProgress<{ file: { id: string } }>(
            item.fileBlob,
            item.fileName || 'file',
            {
              category: item.fileCategory,
              durationSec: item.durationSec,
              width: item.width,
              height: item.height,
              thumbBlob: item.thumbBlob,
            },
            (pct) => {
              activeCallbacks?.onStatusChange(item.clientId, item.chatId, {
                uploadProgress: pct,
                status: 'sending',
              });
            }
          );
          fileId = uploadRes.file.id;
        }

        const res = await apiFetch<{ message: MessageDTO }>(`/api/chats/${item.chatId}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            clientId: item.clientId,
            type: item.type,
            text: item.text,
            replyToId: item.replyToId,
            fileId,
          }),
        });

        await removeItem(item.clientId);
        activeCallbacks?.onQueueCountChange?.(memoryOutbox.size);
        activeCallbacks?.onConfirmed(item.clientId, item.chatId, {
          ...res.message,
          status: res.message.readByAll ? 'read' : 'sent',
        });
      } catch (err) {
        item.attempts += 1;
        item.lastError = (err as Error).message || 'Ошибка отправки';
        await persistItem(item);

        const permanent = item.attempts >= 5;
        activeCallbacks?.onStatusChange(item.clientId, item.chatId, {
          status: permanent ? 'failed' : 'queued',
          error: item.lastError,
        });

        if (!permanent) {
          hasRetryableFailure = true;
          minDelay = Math.min(20000, 1500 * Math.pow(2, item.attempts - 1));
        }
      }
    }
  } finally {
    flushing = false;
    activeCallbacks?.onQueueCountChange?.(memoryOutbox.size);
    if (hasRetryableFailure && typeof navigator !== 'undefined' && navigator.onLine) {
      retryTimer = setTimeout(() => {
        void flushSendQueue();
      }, minDelay);
    }
  }
}

export function getQueueSize(): number {
  return memoryOutbox.size;
}
