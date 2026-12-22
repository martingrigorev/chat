import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { WebSocketServer, WebSocket } from 'ws';
import {
  bootstrapAdminFromEnv,
  cleanupExpiredSessions,
  db,
  ensureGeneralGroupIfMissing,
  hashPassword,
  hashToken,
  initSchema,
  pickAvatarColor,
  verifyPassword,
} from './server/db.ts';
import {
  buildStructuredRelativePath,
  buildThumbnailRelativePath,
  clearTempCache,
  DATA_DIR,
  ensureStorageStructure,
  getStorageStats,
  removeStoredFile,
  resolveSafeDataPath,
  sanitizeExtension,
  TEMP_DIR,
  type FileCategory,
} from './server/storage.ts';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticatorTransport,
} from '@simplewebauthn/server';
import {
  buildOtpAuthUri,
  decryptSecret,
  encryptSecret,
  generateBackupCodes,
  generateQrDataUrl,
  generateTotpSecret,
  getWebAuthnConfig,
  hashBackupCode,
  verifyTotpCode,
} from './server/security.ts';
import {
  EDIT_WINDOW_MS,
  type ChatDTO,
  type ChatMemberDTO,
  type FileAttachmentDTO,
  type MessageDTO,
  type MessageType,
  type PasskeyDTO,
  type ReactionSummary,
  type ReplyPreview,
  type SecurityStatusDTO,
  type UserDTO,
  type UserRole,
} from './shared/types.ts';

ensureStorageStructure();
initSchema();
bootstrapAdminFromEnv();
cleanupExpiredSessions();
clearTempCache(60 * 60 * 1000); // remove stale temp files > 1h

const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_DAYS = Math.max(1, Math.min(365, Number(process.env.SESSION_TTL_DAYS || 30)));
const SESSION_TTL_MS = SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
const CHALLENGE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_UPLOAD_BYTES = Math.max(5, Number(process.env.MAX_UPLOAD_MB || 50)) * 1024 * 1024;
const SESSION_SECRET = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE_NAME = 'chat_session';

// Periodic cleanup every 6 hours
setInterval(() => {
  try {
    cleanupExpiredSessions();
    clearTempCache(60 * 60 * 1000);
  } catch {
    // ignore background error
  }
}, 6 * 60 * 60 * 1000).unref();

// ---------- Signed URL helper (allows <img>, <audio>, <video> streaming without exposing session token) ----------
function signFileId(fileId: string, expUnixSec: number): string {
  return crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`${fileId}.${expUnixSec}`)
    .digest('base64url');
}

function buildFileUrl(fileId: string | null | undefined): string | null {
  if (!fileId) return null;
  const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60; // 7 days
  const sig = signFileId(fileId, exp);
  return `/api/files/${encodeURIComponent(fileId)}?exp=${exp}&sig=${sig}`;
}

function verifyFileSig(fileId: string, expStr: unknown, sigStr: unknown): boolean {
  if (typeof expStr !== 'string' || typeof sigStr !== 'string') return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = signFileId(fileId, exp);
  const a = Buffer.from(sigStr);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------- Cookie & Auth Helpers ----------
function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return req.secure || proto === 'https';
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

interface AuthUserRow {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  avatar_color: string;
  avatar_file_id: string | null;
  bio: string;
  last_seen_at: number;
  created_at: number;
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return { token: auth.slice(7).trim() || null, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME] || null;
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function getUserByToken(token: string | null): AuthUserRow | null {
  if (!token) return null;
  const th = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.avatar_color, u.avatar_file_id,
              u.bio, u.last_seen_at, u.created_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(th, Date.now()) as AuthUserRow | undefined;
  return row ?? null;
}

function createSession(userId: string, deviceName: string): string {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, device_name, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).run(hashToken(rawToken), userId, deviceName.slice(0, 120), now, now + SESSION_TTL_MS);
  return rawToken;
}

function csrfSafeForCookie(req: Request): boolean {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers['x-requested-with'] === 'ChatApp') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return originHost === expectedHost;
  } catch {
    return false;
  }
}

interface AuthedRequest extends Request {
  user?: AuthUserRow;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractToken(req);
  if (viaCookie && !csrfSafeForCookie(req)) {
    res.status(403).json({ error: 'Запрос отклонён (проверка источника)' });
    return;
  }
  const user = getUserByToken(token);
  if (!user || !token) {
    res.status(401).json({ error: 'Требуется авторизация' });
    return;
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Доступно только администратору' });
      return;
    }
    next();
  });
}

// ---------- Rate Limiter for Auth ----------
const authHits = new Map<string, number[]>();
function authRateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown')
    .split(',')[0]
    .trim();
  const now = Date.now();
  const windowMs = 60 * 1000;
  const list = (authHits.get(ip) || []).filter((ts) => now - ts < windowMs);
  if (list.length >= 30) {
    res.status(429).json({ error: 'Слишком много попыток. Подождите минуту.' });
    return;
  }
  list.push(now);
  authHits.set(ip, list);
  next();
}

// ---------- Presence & WebSocket Registry ----------
interface WSClient extends WebSocket {
  userId?: string;
  isAlive?: boolean;
}
const wsClientsByUser = new Map<string, Set<WSClient>>();

function isUserOnline(userId: string): boolean {
  const set = wsClientsByUser.get(userId);
  return !!set && set.size > 0;
}

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastAll(payload: unknown): void {
  const data = JSON.stringify(payload);
  for (const set of wsClientsByUser.values()) {
    for (const ws of set) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    }
  }
}

function broadcastToUsers(userIds: Iterable<string>, payload: unknown, excludeWs?: WebSocket): void {
  const data = JSON.stringify(payload);
  const visited = new Set<string>();
  for (const uid of userIds) {
    if (visited.has(uid)) continue;
    visited.add(uid);
    const set = wsClientsByUser.get(uid);
    if (!set) continue;
    for (const ws of set) {
      if (ws !== excludeWs && ws.readyState === WebSocket.OPEN) {
        ws.send(data);
      }
    }
  }
}

function getChatMemberIds(chatId: string): string[] {
  const rows = db.prepare('SELECT user_id FROM chat_members WHERE chat_id = ?').all(chatId) as Array<{
    user_id: string;
  }>;
  return rows.map((r) => r.user_id);
}

// ---------- DTO Serializers ----------
function serializeUser(row: AuthUserRow): UserDTO {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    avatarColor: row.avatar_color,
    avatarUrl: buildFileUrl(row.avatar_file_id),
    bio: row.bio || '',
    online: isUserOnline(row.id),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };
}

function buildThumbUrl(fileId: string | null | undefined, hasThumb: boolean): string | null {
  if (!fileId || !hasThumb) return null;
  const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60; // 7 days
  const sig = signFileId(fileId, exp);
  return `/api/files/${encodeURIComponent(fileId)}?thumb=1&exp=${exp}&sig=${sig}`;
}

function serializeFile(fileId: string | null): FileAttachmentDTO | null {
  if (!fileId) return null;
  const f = db
    .prepare(
      'SELECT id, category, original_name, mime_type, size_bytes, duration_sec, width, height, thumb_path FROM files WHERE id = ?'
    )
    .get(fileId) as
    | {
        id: string;
        category: FileCategory;
        original_name: string;
        mime_type: string;
        size_bytes: number;
        duration_sec: number | null;
        width: number | null;
        height: number | null;
        thumb_path: string | null;
      }
    | undefined;
  if (!f) return null;
  return {
    id: f.id,
    category: f.category,
    originalName: f.original_name,
    mimeType: f.mime_type,
    sizeBytes: f.size_bytes,
    durationSec: f.duration_sec,
    width: f.width,
    height: f.height,
    url: buildFileUrl(f.id)!,
    thumbUrl: buildThumbUrl(f.id, Boolean(f.thumb_path)),
  };
}

function getReactionsMap(messageIds: number[], viewerUserId: string): Map<number, ReactionSummary[]> {
  const map = new Map<number, ReactionSummary[]>();
  if (messageIds.length === 0) return map;
  const placeholders = messageIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT message_id, user_id, emoji FROM reactions WHERE message_id IN (${placeholders}) ORDER BY created_at ASC`
    )
    .all(...messageIds) as Array<{ message_id: number; user_id: string; emoji: string }>;

  const temp = new Map<number, Map<string, string[]>>();
  for (const r of rows) {
    let byEmoji = temp.get(r.message_id);
    if (!byEmoji) {
      byEmoji = new Map();
      temp.set(r.message_id, byEmoji);
    }
    let users = byEmoji.get(r.emoji);
    if (!users) {
      users = [];
      byEmoji.set(r.emoji, users);
    }
    users.push(r.user_id);
  }
  for (const [msgId, byEmoji] of temp.entries()) {
    const arr: ReactionSummary[] = [];
    for (const [emoji, userIds] of byEmoji.entries()) {
      arr.push({
        emoji,
        count: userIds.length,
        userIds,
        me: userIds.includes(viewerUserId),
      });
    }
    map.set(msgId, arr);
  }
  return map;
}

interface MessageRow {
  id: number;
  client_id: string;
  chat_id: string;
  sender_id: string | null;
  type: MessageType;
  text: string;
  reply_to_id: number | null;
  file_id: string | null;
  created_at: number;
  edited_at: number | null;
  sender_name: string | null;
  sender_role: UserRole | null;
  sender_avatar_color: string | null;
  sender_avatar_file_id: string | null;
}

function hydrateMessages(rows: MessageRow[], viewerUserId: string): MessageDTO[] {
  if (rows.length === 0) return [];
  const msgIds = rows.map((r) => r.id);
  const reactionsMap = getReactionsMap(msgIds, viewerUserId);

  const replyIds = Array.from(new Set(rows.map((r) => r.reply_to_id).filter((id): id is number => id != null)));
  const repliesMap = new Map<number, ReplyPreview>();
  if (replyIds.length > 0) {
    const placeholders = replyIds.map(() => '?').join(',');
    const replyRows = db
      .prepare(
        `SELECT m.id, m.sender_id, m.type, m.text, u.display_name AS sender_name
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE m.id IN (${placeholders})`
      )
      .all(...replyIds) as Array<{
      id: number;
      sender_id: string | null;
      type: MessageType;
      text: string;
      sender_name: string | null;
    }>;
    for (const rr of replyRows) {
      repliesMap.set(rr.id, {
        id: rr.id,
        senderId: rr.sender_id || '',
        senderName: rr.sender_name || 'Удалённый пользователь',
        type: rr.type,
        text: rr.text,
      });
    }
  }

  // Max read message id per chat by OTHER members for double-check marks
  const chatIds = Array.from(new Set(rows.map((r) => r.chat_id)));
  const maxPeerReadByChat = new Map<string, number>();
  for (const cid of chatIds) {
    const row = db
      .prepare(
        `SELECT MAX(last_read_message_id) AS max_read FROM chat_members WHERE chat_id = ? AND user_id != ?`
      )
      .get(cid, viewerUserId) as { max_read: number | null } | undefined;
    maxPeerReadByChat.set(cid, row?.max_read || 0);
  }

  return rows.map((r) => ({
    id: r.id,
    clientId: r.client_id,
    chatId: r.chat_id,
    senderId: r.sender_id || '',
    senderName: r.sender_name || 'Пользователь',
    senderRole: r.sender_role || 'user',
    senderAvatarColor: r.sender_avatar_color || '#3390ec',
    senderAvatarUrl: buildFileUrl(r.sender_avatar_file_id),
    type: r.type,
    text: r.text,
    replyToId: r.reply_to_id,
    replyTo: r.reply_to_id ? repliesMap.get(r.reply_to_id) ?? null : null,
    file: serializeFile(r.file_id),
    reactions: reactionsMap.get(r.id) || [],
    createdAt: r.created_at,
    editedAt: r.edited_at,
    readByAll: r.sender_id === viewerUserId ? (maxPeerReadByChat.get(r.chat_id) || 0) >= r.id : false,
  }));
}

function getMessageById(messageId: number, viewerUserId: string): MessageDTO | null {
  const row = db
    .prepare(
      `SELECT m.id, m.client_id, m.chat_id, m.sender_id, m.type, m.text, m.reply_to_id, m.file_id,
              m.created_at, m.edited_at,
              u.display_name AS sender_name, u.role AS sender_role,
              u.avatar_color AS sender_avatar_color, u.avatar_file_id AS sender_avatar_file_id
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.id = ?`
    )
    .get(messageId) as MessageRow | undefined;
  if (!row) return null;
  return hydrateMessages([row], viewerUserId)[0] || null;
}

function buildChatDTO(chatId: string, viewerUserId: string): ChatDTO | null {
  const chat = db
    .prepare(
      `SELECT c.id, c.type, c.title, c.description, c.avatar_color, c.avatar_file_id,
              c.created_by, c.created_at, c.updated_at,
              cm.last_read_message_id, cm.muted
       FROM chats c
       JOIN chat_members cm ON cm.chat_id = c.id AND cm.user_id = ?
       WHERE c.id = ?`
    )
    .get(viewerUserId, chatId) as
    | {
        id: string;
        type: 'direct' | 'group';
        title: string;
        description: string;
        avatar_color: string;
        avatar_file_id: string | null;
        created_by: string | null;
        created_at: number;
        updated_at: number;
        last_read_message_id: number;
        muted: number;
      }
    | undefined;
  if (!chat) return null;

  const memberRows = db
    .prepare(
      `SELECT cm.user_id, cm.role, cm.last_read_message_id, cm.muted,
              u.username, u.display_name, u.role AS user_role, u.avatar_color, u.avatar_file_id, u.bio, u.last_seen_at, u.created_at
       FROM chat_members cm
       JOIN users u ON u.id = cm.user_id
       WHERE cm.chat_id = ?
       ORDER BY u.display_name COLLATE NOCASE ASC`
    )
    .all(chatId) as Array<{
    user_id: string;
    role: 'owner' | 'member';
    last_read_message_id: number;
    muted: number;
    username: string;
    display_name: string;
    user_role: UserRole;
    avatar_color: string;
    avatar_file_id: string | null;
    bio: string;
    last_seen_at: number;
    created_at: number;
  }>;

  const members: ChatMemberDTO[] = memberRows.map((m) => ({
    userId: m.user_id,
    username: m.username,
    displayName: m.display_name,
    role: m.role,
    userRole: m.user_role,
    avatarColor: m.avatar_color,
    avatarUrl: buildFileUrl(m.avatar_file_id),
    online: isUserOnline(m.user_id),
    lastSeenAt: m.last_seen_at,
    lastReadMessageId: m.last_read_message_id,
    muted: Boolean(m.muted),
  }));

  let peerUser: UserDTO | null = null;
  let title = chat.title;
  let avatarColor = chat.avatar_color;
  let avatarUrl = buildFileUrl(chat.avatar_file_id);

  if (chat.type === 'direct') {
    const peerRow = memberRows.find((m) => m.user_id !== viewerUserId) || memberRows[0];
    if (peerRow) {
      peerUser = {
        id: peerRow.user_id,
        username: peerRow.username,
        displayName: peerRow.display_name,
        role: peerRow.user_role,
        avatarColor: peerRow.avatar_color,
        avatarUrl: buildFileUrl(peerRow.avatar_file_id),
        bio: peerRow.bio || '',
        online: isUserOnline(peerRow.user_id),
        lastSeenAt: peerRow.last_seen_at,
        createdAt: peerRow.created_at,
      };
      title = peerRow.user_id === viewerUserId ? 'Избранное' : peerRow.display_name;
      avatarColor = peerRow.avatar_color;
      avatarUrl = buildFileUrl(peerRow.avatar_file_id);
    }
  }

  const lastRow = db
    .prepare(
      `SELECT m.id, m.client_id, m.chat_id, m.sender_id, m.type, m.text, m.reply_to_id, m.file_id,
              m.created_at, m.edited_at,
              u.display_name AS sender_name, u.role AS sender_role,
              u.avatar_color AS sender_avatar_color, u.avatar_file_id AS sender_avatar_file_id
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.chat_id = ?
       ORDER BY m.id DESC
       LIMIT 1`
    )
    .get(chatId) as MessageRow | undefined;

  const unreadRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM messages
       WHERE chat_id = ? AND id > ? AND (sender_id IS NULL OR sender_id != ?) AND type != 'system'`
    )
    .get(chatId, chat.last_read_message_id, viewerUserId) as { cnt: number };

  return {
    id: chat.id,
    type: chat.type,
    title,
    description: chat.description || '',
    avatarColor,
    avatarUrl,
    createdBy: chat.created_by,
    muted: Boolean(chat.muted),
    unreadCount: unreadRow?.cnt || 0,
    peerUser,
    members,
    lastMessage: lastRow ? hydrateMessages([lastRow], viewerUserId)[0] : null,
    createdAt: chat.created_at,
    updatedAt: chat.updated_at,
  };
}

function deleteOrphanFile(fileId: string | null | undefined): void {
  if (!fileId) return;
  const usedMsg = db.prepare('SELECT 1 FROM messages WHERE file_id = ? LIMIT 1').get(fileId);
  const usedUser = db.prepare('SELECT 1 FROM users WHERE avatar_file_id = ? LIMIT 1').get(fileId);
  const usedChat = db.prepare('SELECT 1 FROM chats WHERE avatar_file_id = ? LIMIT 1').get(fileId);
  if (usedMsg || usedUser || usedChat) return;

  const f = db.prepare('SELECT storage_path, thumb_path FROM files WHERE id = ?').get(fileId) as
    | { storage_path: string; thumb_path: string | null }
    | undefined;
  if (f) {
    removeStoredFile(f.storage_path);
    removeStoredFile(f.thumb_path);
    db.prepare('DELETE FROM files WHERE id = ?').run(fileId);
  }
}

// ---------- Express App ----------
const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// CORS middleware for Capacitor Android APK (https://localhost, capacitor://localhost) and Electron clients
const BUILTIN_APP_ORIGINS = new Set([
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'ionic://localhost',
  'app://-',
]);
const EXTRA_ALLOWED_ORIGINS = new Set(
  [
    process.env.PUBLIC_ORIGIN || '',
    ...(process.env.ALLOWED_ORIGINS || '').split(','),
  ]
    .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean)
);

function isOriginAllowed(origin: string | undefined, req: Request): boolean {
  if (!origin) return false;
  const normalized = origin.trim().replace(/\/+$/, '').toLowerCase();
  if (BUILTIN_APP_ORIGINS.has(normalized) || EXTRA_ALLOWED_ORIGINS.has(normalized)) {
    return true;
  }
  try {
    const u = new URL(origin);
    const originHost = u.host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (originHost === expectedHost) return true;
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return true;
  } catch {
    return false;
  }
  return false;
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Multer staging in structured cache/temp directory
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(TEMP_DIR, { recursive: true });
      cb(null, TEMP_DIR);
    },
    filename: (_req, _file, cb) => {
      cb(null, `${crypto.randomUUID()}.part`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 2,
  },
});

// ---------- Health Check (Docker / Synology) ----------
app.get('/api/health', (_req, res) => {
  if (!res.getHeader('Access-Control-Allow-Origin')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  try {
    db.prepare('SELECT 1').get();
    res.json({ status: 'ok', time: Date.now() });
  } catch (err) {
    res.status(500).json({ status: 'error', message: (err as Error).message });
  }
});

// ---------- Auth Routes ----------
app.get('/api/auth/status', (_req, res) => {
  const adminCount = (
    db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").get() as { cnt: number }
  ).cnt;
  const userCount = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
  res.json({
    needsAdminSetup: adminCount === 0 && !process.env.ADMIN_PASSWORD?.trim(),
    allowRegistration: false,
    userCount,
    editWindowMs: EDIT_WINDOW_MS,
    maxUploadMb: Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)),
  });
});

app.post('/api/auth/setup-admin', authRateLimit, (req, res) => {
  if (process.env.ADMIN_PASSWORD?.trim()) {
    res.status(409).json({ error: 'Администратор уже задан через переменные окружения' });
    return;
  }
  const adminCount = (
    db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").get() as { cnt: number }
  ).cnt;
  if (adminCount > 0) {
    res.status(409).json({ error: 'Администратор уже создан' });
    return;
  }

  const username = String(req.body?.username || 'admin').trim().toLowerCase();
  const displayName = String(req.body?.displayName || 'Администратор').trim();
  const password = String(req.body?.password || '');

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({ error: 'Логин: 3–32 символа (латиница, цифры, . _ -)' });
    return;
  }
  if (password.length < 4 || password.length > 128) {
    res.status(400).json({ error: 'Пароль должен быть от 4 до 128 символов' });
    return;
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  const pwHash = hashPassword(password);

  try {
    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, avatar_color, bio, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, 'admin', ?, '', ?, ?)`
    ).run(id, username, displayName || 'Администратор', pwHash, pickAvatarColor(username), now, now);
  } catch {
    res.status(409).json({ error: 'Такой логин уже занят' });
    return;
  }

  ensureGeneralGroupIfMissing(id);
  const token = createSession(id, String(req.headers['user-agent'] || 'web'));
  setSessionCookie(req, res, token);
  const userRow = db
    .prepare(
      'SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at FROM users WHERE id = ?'
    )
    .get(id) as AuthUserRow;

  res.status(201).json({ token, user: serializeUser(userRow) });
});

app.post('/api/auth/login', authRateLimit, (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    res.status(400).json({ error: 'Введите логин и пароль' });
    return;
  }

  const user = db
    .prepare(
      `SELECT id, username, display_name, password_hash, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at
       FROM users WHERE username = ? COLLATE NOCASE`
    )
    .get(username) as (AuthUserRow & { password_hash: string }) | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Неверный логин или пароль' });
    return;
  }

  // Check if TOTP 2FA is enabled for this user
  const twoFa = db
    .prepare('SELECT enabled FROM user_2fa WHERE user_id = ?')
    .get(user.id) as { enabled: number } | undefined;

  if (twoFa && twoFa.enabled === 1) {
    const mfaToken = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    db.prepare(
      `INSERT INTO auth_challenges (id, user_id, kind, challenge, expires_at)
       VALUES (?, ?, 'mfa_login', 'totp', ?)`
    ).run(hashToken(mfaToken), user.id, now + CHALLENGE_TTL_MS);
    res.json({
      mfaRequired: true,
      mfaToken,
      username: user.username,
    });
    return;
  }

  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), user.id);
  const token = createSession(user.id, String(req.headers['user-agent'] || 'web'));
  setSessionCookie(req, res, token);
  res.json({ token, user: serializeUser(user) });
});

app.post('/api/auth/register', authRateLimit, (_req, res) => {
  res.status(403).json({ error: 'Регистрация отключена. Пользователей создаёт администратор.' });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  const { token } = extractToken(req);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  // Sliding 30-day session renewal
  const newExp = Date.now() + SESSION_TTL_MS;
  if (req.sessionToken) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
      newExp,
      hashToken(req.sessionToken)
    );
    setSessionCookie(req, res, req.sessionToken);
  }
  res.json({
    user: serializeUser(req.user!),
    token: req.sessionToken,
    sessionExpiresAt: newExp,
    editWindowMs: EDIT_WINDOW_MS,
    maxUploadMb: Math.round(MAX_UPLOAD_BYTES / (1024 * 1024)),
  });
});

// ---------- 2FA (TOTP + Backup Codes) Login Verification ----------
app.post('/api/auth/2fa/verify', authRateLimit, (req, res) => {
  const mfaToken = String(req.body?.mfaToken || '');
  const code = String(req.body?.code || '').trim();
  if (!mfaToken || !code) {
    res.status(400).json({ error: 'Введите код подтверждения' });
    return;
  }

  const th = hashToken(mfaToken);
  const challenge = db
    .prepare(
      `SELECT id, user_id, expires_at FROM auth_challenges WHERE id = ? AND kind = 'mfa_login' AND expires_at > ?`
    )
    .get(th, Date.now()) as { id: string; user_id: string | null; expires_at: number } | undefined;

  if (!challenge || !challenge.user_id) {
    res.status(401).json({ error: 'Сессия входа истекла, войдите заново' });
    return;
  }

  const twoFa = db
    .prepare('SELECT totp_secret_enc, enabled FROM user_2fa WHERE user_id = ?')
    .get(challenge.user_id) as { totp_secret_enc: string | null; enabled: number } | undefined;

  if (!twoFa || !twoFa.enabled || !twoFa.totp_secret_enc) {
    db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(th);
    res.status(400).json({ error: '2FA не активна' });
    return;
  }

  const secret = decryptSecret(twoFa.totp_secret_enc, SESSION_SECRET);
  let verified = false;
  let usedBackupCode = false;

  if (secret && verifyTotpCode(secret, code)) {
    verified = true;
  } else {
    const codeHash = hashBackupCode(code, SESSION_SECRET);
    const backup = db
      .prepare('SELECT id FROM totp_backup_codes WHERE user_id = ? AND code_hash = ?')
      .get(challenge.user_id, codeHash) as { id: string } | undefined;
    if (backup) {
      const del = db.prepare('DELETE FROM totp_backup_codes WHERE id = ?').run(backup.id);
      if (del.changes > 0) {
        verified = true;
        usedBackupCode = true;
      }
    }
  }

  if (!verified) {
    res.status(401).json({ error: 'Неверный код 2FA' });
    return;
  }

  // Consume MFA login challenge atomically
  db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(th);

  const user = db
    .prepare(
      `SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at
       FROM users WHERE id = ?`
    )
    .get(challenge.user_id) as AuthUserRow | undefined;

  if (!user) {
    res.status(404).json({ error: 'Пользователь не найден' });
    return;
  }

  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), user.id);
  const token = createSession(user.id, String(req.headers['user-agent'] || 'web'));
  setSessionCookie(req, res, token);
  res.json({ token, user: serializeUser(user), usedBackupCode });
});

// ---------- WebAuthn / Passkey (Fingerprint / Face ID / Windows Hello) Login ----------
app.post('/api/auth/passkey/options', authRateLimit, async (req, res) => {
  try {
    const { rpID } = getWebAuthnConfig(req);
    const username = String(req.body?.username || '').trim().toLowerCase();

    let userId: string | null = null;
    let allowCredentials: Array<{ id: string; transports?: AuthenticatorTransport[] }> = [];

    if (username) {
      const u = db
        .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
        .get(username) as { id: string } | undefined;
      if (u) {
        userId = u.id;
        const rows = db
          .prepare('SELECT id, transports FROM passkeys WHERE user_id = ?')
          .all(u.id) as Array<{ id: string; transports: string }>;
        if (rows.length === 0) {
          res.status(404).json({ error: 'Для этого пользователя не добавлен отпечаток' });
          return;
        }
        allowCredentials = rows.map((r) => {
          let transports: AuthenticatorTransport[] | undefined;
          try {
            const parsed = JSON.parse(r.transports);
            if (Array.isArray(parsed) && parsed.length > 0) transports = parsed;
          } catch {
            // ignore
          }
          return { id: r.id, transports };
        });
      } else {
        res.status(404).json({ error: 'Пользователь не найден' });
        return;
      }
    }

    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials: allowCredentials.length > 0 ? allowCredentials : undefined,
    });

    const challengeId = crypto.randomBytes(24).toString('base64url');
    db.prepare(
      `INSERT INTO auth_challenges (id, user_id, kind, challenge, expires_at)
       VALUES (?, ?, 'webauthn_auth', ?, ?)`
    ).run(hashToken(challengeId), userId, options.challenge, Date.now() + CHALLENGE_TTL_MS);

    res.json({ challengeId, options });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Ошибка Passkey' });
  }
});

app.post('/api/auth/passkey/verify', authRateLimit, async (req, res) => {
  try {
    const challengeId = String(req.body?.challengeId || '');
    const credentialResponse = req.body?.response;
    if (!challengeId || !credentialResponse || typeof credentialResponse !== 'object') {
      res.status(400).json({ error: 'Некорректные данные Passkey' });
      return;
    }

    const th = hashToken(challengeId);
    const chal = db
      .prepare(
        `SELECT id, user_id, challenge, expires_at FROM auth_challenges
         WHERE id = ? AND kind = 'webauthn_auth' AND expires_at > ?`
      )
      .get(th, Date.now()) as
      | { id: string; user_id: string | null; challenge: string; expires_at: number }
      | undefined;

    if (!chal) {
      res.status(401).json({ error: 'Запрос истёк, попробуйте снова' });
      return;
    }

    // Consume challenge atomically
    db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(th);

    const credId = String((credentialResponse as { id?: string }).id || '');
    if (!credId) {
      res.status(400).json({ error: 'Не указан идентификатор ключа' });
      return;
    }

    const passkeyRow = db
      .prepare('SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ?')
      .get(credId) as
      | { id: string; user_id: string; public_key: string; counter: number; transports: string }
      | undefined;

    if (!passkeyRow) {
      res.status(401).json({ error: 'Отпечаток не найден' });
      return;
    }

    if (chal.user_id && chal.user_id !== passkeyRow.user_id) {
      res.status(403).json({ error: 'Ключ не принадлежит этому пользователю' });
      return;
    }

    let transports: AuthenticatorTransport[] | undefined;
    try {
      const parsed = JSON.parse(passkeyRow.transports);
      if (Array.isArray(parsed)) transports = parsed;
    } catch {
      // ignore
    }

    const { rpID, expectedOrigins } = getWebAuthnConfig(req);
    const verification = await verifyAuthenticationResponse({
      response: credentialResponse,
      expectedChallenge: chal.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      credential: {
        id: passkeyRow.id,
        publicKey: new Uint8Array(Buffer.from(passkeyRow.public_key, 'base64url')),
        counter: passkeyRow.counter,
        transports,
      },
      requireUserVerification: false,
    });

    if (!verification.verified) {
      res.status(401).json({ error: 'Не удалось подтвердить отпечаток' });
      return;
    }

    const now = Date.now();
    db.prepare('UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(
      verification.authenticationInfo.newCounter,
      now,
      passkeyRow.id
    );

    const user = db
      .prepare(
        `SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at
         FROM users WHERE id = ?`
      )
      .get(passkeyRow.user_id) as AuthUserRow | undefined;

    if (!user) {
      res.status(404).json({ error: 'Пользователь не найден' });
      return;
    }

    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
    const token = createSession(user.id, String(req.headers['user-agent'] || 'passkey'));
    setSessionCookie(req, res, token);
    res.json({ token, user: serializeUser(user) });
  } catch (err) {
    res.status(401).json({ error: (err as Error).message || 'Ошибка проверки отпечатка' });
  }
});

// ---------- Account Security Management (2FA & Passkeys) ----------
function getSecurityStatus(userId: string): SecurityStatusDTO {
  const twoFa = db
    .prepare('SELECT enabled FROM user_2fa WHERE user_id = ?')
    .get(userId) as { enabled: number } | undefined;
  const backupCnt = (
    db.prepare('SELECT COUNT(*) AS cnt FROM totp_backup_codes WHERE user_id = ?').get(userId) as {
      cnt: number;
    }
  ).cnt;
  const rows = db
    .prepare(
      'SELECT id, device_name, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at DESC'
    )
    .all(userId) as Array<{
    id: string;
    device_name: string;
    created_at: number;
    last_used_at: number | null;
  }>;
  const passkeys: PasskeyDTO[] = rows.map((r) => ({
    id: r.id,
    deviceName: r.device_name,
    createdAt: r.created_at,
    lastUsedAt: r.last_used_at,
  }));
  return {
    totpEnabled: Boolean(twoFa && twoFa.enabled === 1),
    backupCodesLeft: backupCnt,
    passkeys,
  };
}

app.get('/api/security/status', requireAuth, (req: AuthedRequest, res) => {
  res.json(getSecurityStatus(req.user!.id));
});

app.post('/api/security/2fa/setup', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const userId = req.user!.id;
    const secret = generateTotpSecret();
    const enc = encryptSecret(secret, SESSION_SECRET);
    const existing = db.prepare('SELECT user_id FROM user_2fa WHERE user_id = ?').get(userId);
    if (existing) {
      db.prepare('UPDATE user_2fa SET pending_secret_enc = ? WHERE user_id = ?').run(enc, userId);
    } else {
      db.prepare(
        'INSERT INTO user_2fa (user_id, totp_secret_enc, pending_secret_enc, enabled, enabled_at) VALUES (?, NULL, ?, 0, NULL)'
      ).run(userId, enc);
    }
    const uri = buildOtpAuthUri(secret, req.user!.username, 'Chat');
    const qrDataUrl = await generateQrDataUrl(uri);
    res.json({ secret, uri, qrDataUrl });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Ошибка настройки 2FA' });
  }
});

app.post('/api/security/2fa/enable', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const code = String(req.body?.code || '').trim();
  const row = db
    .prepare('SELECT pending_secret_enc FROM user_2fa WHERE user_id = ?')
    .get(userId) as { pending_secret_enc: string | null } | undefined;

  if (!row || !row.pending_secret_enc) {
    res.status(400).json({ error: 'Сначала начните настройку 2FA' });
    return;
  }

  const secret = decryptSecret(row.pending_secret_enc, SESSION_SECRET);
  if (!secret || !verifyTotpCode(secret, code)) {
    res.status(400).json({ error: 'Неверный 6-значный код' });
    return;
  }

  const now = Date.now();
  const backupCodes = generateBackupCodes(8);

  const tx = db.transaction(() => {
    db.prepare(
      'UPDATE user_2fa SET totp_secret_enc = ?, pending_secret_enc = NULL, enabled = 1, enabled_at = ? WHERE user_id = ?'
    ).run(row.pending_secret_enc, now, userId);
    db.prepare('DELETE FROM totp_backup_codes WHERE user_id = ?').run(userId);
    const ins = db.prepare(
      'INSERT INTO totp_backup_codes (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const c of backupCodes) {
      ins.run(crypto.randomUUID(), userId, hashBackupCode(c, SESSION_SECRET), now);
    }
  });
  tx();

  res.json({ ok: true, backupCodes, status: getSecurityStatus(userId) });
});

app.post('/api/security/2fa/disable', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const password = String(req.body?.password || '');
  const pwRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    | { password_hash: string }
    | undefined;
  if (!pwRow || !verifyPassword(password, pwRow.password_hash)) {
    res.status(403).json({ error: 'Неверный пароль' });
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM user_2fa WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM totp_backup_codes WHERE user_id = ?').run(userId);
  });
  tx();

  res.json({ ok: true, status: getSecurityStatus(userId) });
});

app.post('/api/security/2fa/backup-codes', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const password = String(req.body?.password || '');
  const pwRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
    | { password_hash: string }
    | undefined;
  if (!pwRow || !verifyPassword(password, pwRow.password_hash)) {
    res.status(403).json({ error: 'Неверный пароль' });
    return;
  }

  const twoFa = db
    .prepare('SELECT enabled FROM user_2fa WHERE user_id = ?')
    .get(userId) as { enabled: number } | undefined;
  if (!twoFa || !twoFa.enabled) {
    res.status(400).json({ error: '2FA не включена' });
    return;
  }

  const now = Date.now();
  const backupCodes = generateBackupCodes(8);
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM totp_backup_codes WHERE user_id = ?').run(userId);
    const ins = db.prepare(
      'INSERT INTO totp_backup_codes (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const c of backupCodes) {
      ins.run(crypto.randomUUID(), userId, hashBackupCode(c, SESSION_SECRET), now);
    }
  });
  tx();

  res.json({ ok: true, backupCodes, status: getSecurityStatus(userId) });
});

app.post('/api/security/passkeys/register/options', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const { rpName, rpID } = getWebAuthnConfig(req);
    const existingRows = db
      .prepare('SELECT id, transports FROM passkeys WHERE user_id = ?')
      .all(user.id) as Array<{ id: string; transports: string }>;

    const excludeCredentials = existingRows.map((r) => {
      let transports: AuthenticatorTransport[] | undefined;
      try {
        const parsed = JSON.parse(r.transports);
        if (Array.isArray(parsed) && parsed.length > 0) transports = parsed;
      } catch {
        // ignore
      }
      return { id: r.id, transports };
    });

    const options = await generateRegistrationOptions({
      rpName,
      rpID,
      userID: new Uint8Array(Buffer.from(user.id, 'utf8')),
      userName: user.username,
      userDisplayName: user.display_name,
      attestationType: 'none',
      excludeCredentials,
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const challengeId = crypto.randomBytes(24).toString('base64url');
    db.prepare(
      `INSERT INTO auth_challenges (id, user_id, kind, challenge, expires_at)
       VALUES (?, ?, 'webauthn_reg', ?, ?)`
    ).run(hashToken(challengeId), user.id, options.challenge, Date.now() + CHALLENGE_TTL_MS);

    res.json({ challengeId, options });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Ошибка регистрации Passkey' });
  }
});

app.post('/api/security/passkeys/register/verify', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const userId = req.user!.id;
    const challengeId = String(req.body?.challengeId || '');
    const deviceName = String(req.body?.deviceName || '').trim().slice(0, 64) || 'Device';
    const credentialResponse = req.body?.response;

    if (!challengeId || !credentialResponse || typeof credentialResponse !== 'object') {
      res.status(400).json({ error: 'Некорректные данные Passkey' });
      return;
    }

    const th = hashToken(challengeId);
    const chal = db
      .prepare(
        `SELECT id, challenge FROM auth_challenges
         WHERE id = ? AND user_id = ? AND kind = 'webauthn_reg' AND expires_at > ?`
      )
      .get(th, userId, Date.now()) as { id: string; challenge: string } | undefined;

    if (!chal) {
      res.status(400).json({ error: 'Запрос регистрации истёк' });
      return;
    }

    db.prepare('DELETE FROM auth_challenges WHERE id = ?').run(th);

    const { rpID, expectedOrigins } = getWebAuthnConfig(req);
    const verification = await verifyRegistrationResponse({
      response: credentialResponse,
      expectedChallenge: chal.challenge,
      expectedOrigin: expectedOrigins,
      expectedRPID: rpID,
      requireUserVerification: false,
    });

    if (!verification.verified || !verification.registrationInfo) {
      res.status(400).json({ error: 'Не удалось привязать отпечаток' });
      return;
    }

    const { credential } = verification.registrationInfo;
    const pubKeyB64 = Buffer.from(credential.publicKey).toString('base64url');
    const transports = JSON.stringify(credential.transports || []);
    const now = Date.now();

    db.prepare(
      `INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_name, created_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`
    ).run(credential.id, userId, pubKeyB64, credential.counter, transports, deviceName, now);

    res.status(201).json({ ok: true, status: getSecurityStatus(userId) });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message || 'Ошибка привязки отпечатка' });
  }
});

app.delete('/api/security/passkeys/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const passkeyId = String(req.params.id || '');
  db.prepare('DELETE FROM passkeys WHERE id = ? AND user_id = ?').run(passkeyId, userId);
  res.json({ ok: true, status: getSecurityStatus(userId) });
});

// ---------- Profile ----------
app.patch('/api/profile', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const displayName =
    req.body?.displayName !== undefined ? String(req.body.displayName).trim() : req.user!.display_name;
  const username =
    req.body?.username !== undefined ? String(req.body.username).trim().toLowerCase() : req.user!.username;
  const bio = req.body?.bio !== undefined ? String(req.body.bio).trim().slice(0, 200) : req.user!.bio;
  const avatarFileId =
    req.body?.avatarFileId !== undefined ? (req.body.avatarFileId ? String(req.body.avatarFileId) : null) : req.user!.avatar_file_id;

  if (!displayName || displayName.length > 64) {
    res.status(400).json({ error: 'Имя: 1–64 символа' });
    return;
  }

  if (username !== req.user!.username) {
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      res.status(400).json({ error: 'Логин: 3–32 символа (a-z, 0-9, . _ -)' });
      return;
    }
    const taken = db
      .prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id != ?')
      .get(username, userId);
    if (taken) {
      res.status(409).json({ error: 'Логин занят' });
      return;
    }
  }

  const prevAvatar = req.user!.avatar_file_id;
  if (avatarFileId && avatarFileId !== prevAvatar) {
    const f = db
      .prepare("SELECT id FROM files WHERE id = ? AND category = 'avatars' AND uploader_id = ?")
      .get(avatarFileId, userId);
    if (!f) {
      res.status(400).json({ error: 'Аватар не найден' });
      return;
    }
  }

  // Optional password change with current password verification
  if (req.body?.newPassword) {
    const currentPass = String(req.body?.currentPassword || '');
    const newPass = String(req.body?.newPassword || '');
    if (newPass.length < 4 || newPass.length > 128) {
      res.status(400).json({ error: 'Пароль: 4–128 символов' });
      return;
    }
    const pwRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as
      | { password_hash: string }
      | undefined;
    if (!pwRow || !verifyPassword(currentPass, pwRow.password_hash)) {
      res.status(403).json({ error: 'Неверный текущий пароль' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPass), userId);
  }

  db.prepare('UPDATE users SET username = ?, display_name = ?, bio = ?, avatar_file_id = ? WHERE id = ?').run(
    username,
    displayName,
    bio,
    avatarFileId,
    userId
  );

  if (prevAvatar && prevAvatar !== avatarFileId) {
    deleteOrphanFile(prevAvatar);
  }

  const updated = db
    .prepare(
      'SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at FROM users WHERE id = ?'
    )
    .get(userId) as AuthUserRow;
  const dto = serializeUser(updated);
  broadcastAll({ type: 'user:updated', user: dto });
  res.json({ user: dto });
});

// ---------- Users (Everyone sees everyone!) ----------
app.get('/api/users', requireAuth, (_req: AuthedRequest, res) => {
  const rows = db
    .prepare(
      'SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at FROM users ORDER BY display_name COLLATE NOCASE ASC'
    )
    .all() as AuthUserRow[];
  res.json({ users: rows.map(serializeUser) });
});

// ---------- Admin User & Storage Management ----------
app.post('/api/admin/users', requireAdmin, (req: AuthedRequest, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const displayName = String(req.body?.displayName || '').trim() || username;
  const password = String(req.body?.password || '');
  const role: UserRole = req.body?.role === 'admin' ? 'admin' : 'user';

  if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({ error: 'Логин: 3–32 символа (латиница, цифры, . _ -)' });
    return;
  }
  if (password.length < 4 || password.length > 128) {
    res.status(400).json({ error: 'Пароль должен быть от 4 до 128 символов' });
    return;
  }
  if (db.prepare('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE').get(username)) {
    res.status(409).json({ error: 'Логин уже занят' });
    return;
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, avatar_color, bio, last_seen_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`
  ).run(id, username, displayName, hashPassword(password), role, pickAvatarColor(username), now, now);

  ensureGeneralGroupIfMissing(id);
  const row = db
    .prepare(
      'SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at FROM users WHERE id = ?'
    )
    .get(id) as AuthUserRow;
  const dto = serializeUser(row);
  broadcastAll({ type: 'user:created', user: dto });
  res.status(201).json({ user: dto });
});

app.patch('/api/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  const existing = db
    .prepare(
      'SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at FROM users WHERE id = ?'
    )
    .get(targetId) as AuthUserRow | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Пользователь не найден' });
    return;
  }

  const displayName =
    req.body?.displayName !== undefined ? String(req.body.displayName).trim() : existing.display_name;
  const role: UserRole =
    req.body?.role === 'admin' || req.body?.role === 'user' ? req.body.role : existing.role;

  // Prevent demoting the very last admin
  if (existing.role === 'admin' && role === 'user') {
    const adminCount = (
      db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").get() as { cnt: number }
    ).cnt;
    if (adminCount <= 1) {
      res.status(400).json({ error: 'Нельзя снять роль у последнего администратора' });
      return;
    }
  }

  db.prepare('UPDATE users SET display_name = ?, role = ? WHERE id = ?').run(displayName, role, targetId);

  if (req.body?.newPassword) {
    const newPass = String(req.body.newPassword);
    if (newPass.length < 4 || newPass.length > 128) {
      res.status(400).json({ error: 'Новый пароль: 4–128 символов' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(newPass), targetId);
    // Invalidate sessions of that user on password reset
    if (targetId !== req.user!.id) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }
  }

  const updated = db
    .prepare(
      'SELECT id, username, display_name, role, avatar_color, avatar_file_id, bio, last_seen_at, created_at FROM users WHERE id = ?'
    )
    .get(targetId) as AuthUserRow;
  const dto = serializeUser(updated);
  broadcastAll({ type: 'user:updated', user: dto });
  res.json({ user: dto });
});

app.delete('/api/admin/users/:id', requireAdmin, (req: AuthedRequest, res) => {
  const targetId = String(req.params.id);
  if (targetId === req.user!.id) {
    res.status(400).json({ error: 'Нельзя удалить свою учётную запись' });
    return;
  }
  const existing = db.prepare('SELECT id, avatar_file_id FROM users WHERE id = ?').get(targetId) as
    | { id: string; avatar_file_id: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Пользователь не найден' });
    return;
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
  if (existing.avatar_file_id) deleteOrphanFile(existing.avatar_file_id);

  // Disconnect active sockets
  const set = wsClientsByUser.get(targetId);
  if (set) {
    for (const ws of set) ws.close(4001, 'account_deleted');
    wsClientsByUser.delete(targetId);
  }
  broadcastAll({ type: 'user:deleted', userId: targetId });
  res.json({ ok: true });
});

app.get('/api/admin/storage', requireAdmin, (_req: AuthedRequest, res) => {
  res.json(getStorageStats());
});

app.post('/api/admin/cache/clear', requireAdmin, (_req: AuthedRequest, res) => {
  const result = clearTempCache(0);
  res.json({ ...result, stats: getStorageStats() });
});

// ---------- Chats ----------
app.get('/api/chats', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT c.id FROM chats c
       JOIN chat_members cm ON cm.chat_id = c.id
       WHERE cm.user_id = ?
       ORDER BY c.updated_at DESC`
    )
    .all(userId) as Array<{ id: string }>;

  const chats = rows
    .map((r) => buildChatDTO(r.id, userId))
    .filter((c): c is ChatDTO => c !== null);
  res.json({ chats });
});

app.post('/api/chats/direct', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const peerId = String(req.body?.peerId || '').trim();
  if (!peerId) {
    res.status(400).json({ error: 'Укажите пользователя' });
    return;
  }
  const peer = db.prepare('SELECT id FROM users WHERE id = ?').get(peerId);
  if (!peer) {
    res.status(404).json({ error: 'Пользователь не найден' });
    return;
  }

  const directKey = [userId, peerId].sort().join(':');
  const existing = db.prepare('SELECT id FROM chats WHERE direct_key = ?').get(directKey) as
    | { id: string }
    | undefined;
  if (existing) {
    const dto = buildChatDTO(existing.id, userId);
    res.json({ chat: dto });
    return;
  }

  const chatId = crypto.randomUUID();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO chats (id, type, title, description, avatar_color, created_by, direct_key, created_at, updated_at)
       VALUES (?, 'direct', '', '', ?, ?, ?, ?, ?)`
    ).run(chatId, pickAvatarColor(directKey), userId, directKey, now, now);

    db.prepare(
      `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
       VALUES (?, ?, 'member', 0, 0, ?)`
    ).run(chatId, userId, now);
    if (peerId !== userId) {
      db.prepare(
        `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
         VALUES (?, ?, 'member', 0, 0, ?)`
      ).run(chatId, peerId, now);
    }
  });
  tx();

  const senderDto = buildChatDTO(chatId, userId)!;
  broadcastToUsers([userId], { type: 'chat:created', chat: senderDto });
  if (peerId !== userId) {
    const peerDto = buildChatDTO(chatId, peerId)!;
    broadcastToUsers([peerId], { type: 'chat:created', chat: peerDto });
  }

  res.status(201).json({ chat: senderDto });
});

app.post('/api/chats/group', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim().slice(0, 300);
  const rawMembers: string[] = Array.isArray(req.body?.memberIds) ? req.body.memberIds.map(String) : [];

  if (title.length < 1 || title.length > 80) {
    res.status(400).json({ error: 'Название группы: от 1 до 80 символов' });
    return;
  }

  const memberIds = Array.from(new Set([userId, ...rawMembers]));
  const validUsers = db
    .prepare(`SELECT id FROM users WHERE id IN (${memberIds.map(() => '?').join(',')})`)
    .all(...memberIds) as Array<{ id: string }>;
  const validIds = validUsers.map((u) => u.id);

  const chatId = crypto.randomUUID();
  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO chats (id, type, title, description, avatar_color, created_by, created_at, updated_at)
       VALUES (?, 'group', ?, ?, ?, ?, ?, ?)`
    ).run(chatId, title, description, pickAvatarColor(chatId + title), userId, now, now);

    const insertMember = db.prepare(
      `INSERT INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
       VALUES (?, ?, ?, 0, 0, ?)`
    );
    for (const uid of validIds) {
      insertMember.run(chatId, uid, uid === userId ? 'owner' : 'member', now);
    }

    db.prepare(
      `INSERT INTO messages (client_id, chat_id, sender_id, type, text, created_at)
       VALUES (?, ?, ?, 'system', ?, ?)`
    ).run(crypto.randomUUID(), chatId, userId, `Группа «${title}» создана`, now);
  });
  tx();

  for (const uid of validIds) {
    const dto = buildChatDTO(chatId, uid);
    if (dto) broadcastToUsers([uid], { type: 'chat:created', chat: dto });
  }

  res.status(201).json({ chat: buildChatDTO(chatId, userId) });
});

app.patch('/api/chats/:chatId', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const chatId = String(req.params.chatId);
  const member = db
    .prepare('SELECT role, muted FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, userId) as { role: 'owner' | 'member'; muted: number } | undefined;
  if (!member) {
    res.status(403).json({ error: 'Вы не состоите в этом чате' });
    return;
  }

  const chat = db.prepare('SELECT id, type, title, description, avatar_file_id FROM chats WHERE id = ?').get(chatId) as {
    id: string;
    type: 'direct' | 'group';
    title: string;
    description: string;
    avatar_file_id: string | null;
  };

  if (typeof req.body?.muted === 'boolean') {
    db.prepare('UPDATE chat_members SET muted = ? WHERE chat_id = ? AND user_id = ?').run(
      req.body.muted ? 1 : 0,
      chatId,
      userId
    );
  }

  const isPrivileged = member.role === 'owner' || req.user!.role === 'admin';

  if (
    chat.type === 'group' &&
    (req.body?.title !== undefined || req.body?.description !== undefined || req.body?.avatarFileId !== undefined)
  ) {
    if (!isPrivileged) {
      res.status(403).json({ error: 'Недостаточно прав' });
      return;
    }
    const newTitle = req.body.title !== undefined ? String(req.body.title).trim() : chat.title;
    const newDesc =
      req.body.description !== undefined ? String(req.body.description).trim().slice(0, 300) : chat.description;
    const newAvatarId =
      req.body.avatarFileId !== undefined
        ? req.body.avatarFileId
          ? String(req.body.avatarFileId)
          : null
        : chat.avatar_file_id;

    if (!newTitle || newTitle.length > 80) {
      res.status(400).json({ error: 'Название: 1–80 символов' });
      return;
    }

    if (newAvatarId && newAvatarId !== chat.avatar_file_id) {
      const f = db
        .prepare("SELECT id FROM files WHERE id = ? AND category = 'avatars' AND uploader_id = ?")
        .get(newAvatarId, userId);
      if (!f) {
        res.status(400).json({ error: 'Аватар не найден' });
        return;
      }
    }

    db.prepare('UPDATE chats SET title = ?, description = ?, avatar_file_id = ?, updated_at = ? WHERE id = ?').run(
      newTitle,
      newDesc,
      newAvatarId,
      Date.now(),
      chatId
    );
    if (chat.avatar_file_id && chat.avatar_file_id !== newAvatarId) {
      deleteOrphanFile(chat.avatar_file_id);
    }
  }

  if (chat.type === 'group' && Array.isArray(req.body?.addMemberIds)) {
    if (!isPrivileged) {
      res.status(403).json({ error: 'Недостаточно прав для добавления участников' });
      return;
    }
    const addIds: string[] = req.body.addMemberIds.map(String);
    const now = Date.now();
    const insertM = db.prepare(
      `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
       VALUES (?, ?, 'member', 0, 0, ?)`
    );
    for (const uid of addIds) {
      if (db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid)) {
        const info = insertM.run(chatId, uid, now);
        if (info.changes > 0) {
          const dto = buildChatDTO(chatId, uid);
          if (dto) broadcastToUsers([uid], { type: 'chat:created', chat: dto });
        }
      }
    }
  }

  if (chat.type === 'group' && typeof req.body?.removeMemberId === 'string') {
    const rmId = req.body.removeMemberId;
    if (rmId !== userId && !isPrivileged) {
      res.status(403).json({ error: 'Недостаточно прав для удаления участника' });
      return;
    }
    db.prepare('DELETE FROM chat_members WHERE chat_id = ? AND user_id = ?').run(chatId, rmId);
    broadcastToUsers([rmId], { type: 'chat:deleted', chatId });
  }

  const allMemberIds = getChatMemberIds(chatId);
  for (const uid of allMemberIds) {
    const dto = buildChatDTO(chatId, uid);
    if (dto) broadcastToUsers([uid], { type: 'chat:updated', chat: dto });
  }

  res.json({ chat: buildChatDTO(chatId, userId) });
});

app.delete('/api/chats/:chatId', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const chatId = String(req.params.chatId);
  const member = db
    .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, userId) as { role: 'owner' | 'member' } | undefined;
  const chat = db.prepare('SELECT id, type FROM chats WHERE id = ?').get(chatId) as
    | { id: string; type: 'direct' | 'group' }
    | undefined;
  if (!chat) {
    res.status(404).json({ error: 'Чат не найден' });
    return;
  }
  if (!member && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Нет доступа к чату' });
    return;
  }
  if (chat.type === 'group' && member?.role !== 'owner' && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Удалить группу может только создатель или администратор' });
    return;
  }

  const memberIds = getChatMemberIds(chatId);
  const fileIds = (
    db.prepare('SELECT file_id FROM messages WHERE chat_id = ? AND file_id IS NOT NULL').all(chatId) as Array<{
      file_id: string;
    }>
  ).map((r) => r.file_id);

  db.prepare('DELETE FROM chats WHERE id = ?').run(chatId);
  for (const fid of fileIds) deleteOrphanFile(fid);

  broadcastToUsers(memberIds, { type: 'chat:deleted', chatId });
  res.json({ ok: true });
});

// Clear entire chat history (messages + orphaned media)
app.delete('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const chatId = String(req.params.chatId);
  const member = db
    .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, userId) as { role: 'owner' | 'member' } | undefined;
  const chat = db.prepare('SELECT id, type FROM chats WHERE id = ?').get(chatId) as
    | { id: string; type: 'direct' | 'group' }
    | undefined;
  if (!chat) {
    res.status(404).json({ error: 'Чат не найден' });
    return;
  }
  if (!member && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Нет доступа к чату' });
    return;
  }
  if (chat.type === 'group' && member?.role !== 'owner' && req.user!.role !== 'admin') {
    res.status(403).json({ error: 'Очистить групповой чат может создатель или администратор' });
    return;
  }

  const fileIds = (
    db.prepare('SELECT file_id FROM messages WHERE chat_id = ? AND file_id IS NOT NULL').all(chatId) as Array<{
      file_id: string;
    }>
  ).map((r) => r.file_id);

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM messages WHERE chat_id = ?').run(chatId);
    db.prepare('UPDATE chat_members SET last_read_message_id = 0 WHERE chat_id = ?').run(chatId);
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(Date.now(), chatId);
  });
  tx();

  for (const fid of fileIds) deleteOrphanFile(fid);

  const memberIds = getChatMemberIds(chatId);
  broadcastToUsers(memberIds, { type: 'chat:cleared', chatId });
  res.json({ ok: true });
});

// ---------- Messages ----------
app.get('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const chatId = String(req.params.chatId);
  const member = db
    .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, userId);
  if (!member) {
    res.status(403).json({ error: 'Нет доступа к чату' });
    return;
  }

  const limit = Math.min(100, Math.max(10, Number(req.query.limit || 50)));
  const before = req.query.before ? Number(req.query.before) : null;
  const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';

  let rows: MessageRow[];
  if (search) {
    const like = `%${search}%`;
    rows = db
      .prepare(
        `SELECT m.id, m.client_id, m.chat_id, m.sender_id, m.type, m.text, m.reply_to_id, m.file_id,
                m.created_at, m.edited_at,
                u.display_name AS sender_name, u.role AS sender_role,
                u.avatar_color AS sender_avatar_color, u.avatar_file_id AS sender_avatar_file_id
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE m.chat_id = ? AND m.text LIKE ?
         ORDER BY m.id DESC
         LIMIT ?`
      )
      .all(chatId, like, limit) as MessageRow[];
  } else if (before && Number.isFinite(before)) {
    rows = db
      .prepare(
        `SELECT m.id, m.client_id, m.chat_id, m.sender_id, m.type, m.text, m.reply_to_id, m.file_id,
                m.created_at, m.edited_at,
                u.display_name AS sender_name, u.role AS sender_role,
                u.avatar_color AS sender_avatar_color, u.avatar_file_id AS sender_avatar_file_id
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE m.chat_id = ? AND m.id < ?
         ORDER BY m.id DESC
         LIMIT ?`
      )
      .all(chatId, before, limit) as MessageRow[];
  } else {
    rows = db
      .prepare(
        `SELECT m.id, m.client_id, m.chat_id, m.sender_id, m.type, m.text, m.reply_to_id, m.file_id,
                m.created_at, m.edited_at,
                u.display_name AS sender_name, u.role AS sender_role,
                u.avatar_color AS sender_avatar_color, u.avatar_file_id AS sender_avatar_file_id
         FROM messages m
         LEFT JOIN users u ON u.id = m.sender_id
         WHERE m.chat_id = ?
         ORDER BY m.id DESC
         LIMIT ?`
      )
      .all(chatId, limit) as MessageRow[];
  }

  const hasMore = rows.length === limit;
  const messages = hydrateMessages(rows.reverse(), userId);
  res.json({ messages, hasMore });
});

app.post('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const chatId = String(req.params.chatId);
  const member = db
    .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, userId);
  if (!member) {
    res.status(403).json({ error: 'Вы не состоите в этом чате' });
    return;
  }

  const clientId = String(req.body?.clientId || crypto.randomUUID()).slice(0, 80);
  const rawType = String(req.body?.type || 'text');
  const allowedTypes: MessageType[] = ['text', 'image', 'file', 'voice', 'video_note'];
  const type: MessageType = allowedTypes.includes(rawType as MessageType) ? (rawType as MessageType) : 'text';
  const text = String(req.body?.text || '').trim().slice(0, 8000);
  const replyToId = req.body?.replyToId ? Number(req.body.replyToId) : null;
  const fileId = req.body?.fileId ? String(req.body.fileId) : null;

  if (type === 'text' && !text) {
    res.status(400).json({ error: 'Пустое сообщение' });
    return;
  }
  if (type !== 'text' && !fileId) {
    res.status(400).json({ error: 'Отсутствует прикреплённый файл' });
    return;
  }

  // Idempotent duplicate check (for send queue retries & reconnects)
  const dup = db
    .prepare('SELECT id FROM messages WHERE sender_id = ? AND client_id = ?')
    .get(userId, clientId) as { id: number } | undefined;
  if (dup) {
    const existingDto = getMessageById(dup.id, userId);
    res.status(200).json({ message: existingDto, duplicate: true });
    return;
  }

  if (fileId) {
    const f = db.prepare('SELECT id FROM files WHERE id = ? AND uploader_id = ?').get(fileId, userId);
    if (!f) {
      res.status(400).json({ error: 'Файл не найден' });
      return;
    }
  }

  let validReplyId: number | null = null;
  if (replyToId && Number.isFinite(replyToId)) {
    const r = db.prepare('SELECT id FROM messages WHERE id = ? AND chat_id = ?').get(replyToId, chatId);
    if (r) validReplyId = replyToId;
  }

  const now = Date.now();
  let insertedId = 0;
  const tx = db.transaction(() => {
    const info = db
      .prepare(
        `INSERT INTO messages (client_id, chat_id, sender_id, type, text, reply_to_id, file_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(clientId, chatId, userId, type, text, validReplyId, fileId, now);
    insertedId = Number(info.lastInsertRowid);
    db.prepare('UPDATE chats SET updated_at = ? WHERE id = ?').run(now, chatId);
    db.prepare(
      'UPDATE chat_members SET last_read_message_id = MAX(last_read_message_id, ?) WHERE chat_id = ? AND user_id = ?'
    ).run(insertedId, chatId, userId);
  });
  tx();

  const message = getMessageById(insertedId, userId)!;
  const memberIds = getChatMemberIds(chatId);
  for (const uid of memberIds) {
    const personalized = getMessageById(insertedId, uid);
    if (personalized) {
      broadcastToUsers([uid], { type: 'message:new', message: personalized });
    }
  }

  res.status(201).json({ message });
});

app.patch('/api/messages/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const msgId = Number(req.params.id);
  const text = String(req.body?.text || '').trim().slice(0, 8000);
  if (!text) {
    res.status(400).json({ error: 'Текст сообщения не может быть пустым' });
    return;
  }

  const msg = db
    .prepare('SELECT id, chat_id, sender_id, type, created_at FROM messages WHERE id = ?')
    .get(msgId) as { id: number; chat_id: string; sender_id: string | null; type: MessageType; created_at: number } | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Сообщение не найдено' });
    return;
  }
  if (msg.sender_id !== userId) {
    res.status(403).json({ error: 'Редактировать можно только свои сообщения' });
    return;
  }
  if (msg.type === 'voice' || msg.type === 'video_note' || msg.type === 'system') {
    res.status(400).json({ error: 'Этот тип сообщения нельзя редактировать' });
    return;
  }
  if (Date.now() - msg.created_at > EDIT_WINDOW_MS) {
    res.status(403).json({ error: 'Время редактирования истекло (15 минут)' });
    return;
  }

  const now = Date.now();
  db.prepare('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?').run(text, now, msgId);

  const memberIds = getChatMemberIds(msg.chat_id);
  for (const uid of memberIds) {
    const updated = getMessageById(msgId, uid);
    if (updated) {
      broadcastToUsers([uid], { type: 'message:updated', message: updated });
    }
  }
  res.json({ message: getMessageById(msgId, userId) });
});

app.delete('/api/messages/:id', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const msgId = Number(req.params.id);
  const msg = db
    .prepare('SELECT id, chat_id, sender_id, file_id FROM messages WHERE id = ?')
    .get(msgId) as { id: number; chat_id: string; sender_id: string | null; file_id: string | null } | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Сообщение не найдено' });
    return;
  }

  const member = db
    .prepare('SELECT role FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(msg.chat_id, userId) as { role: 'owner' | 'member' } | undefined;
  const canDelete =
    msg.sender_id === userId || req.user!.role === 'admin' || member?.role === 'owner';
  if (!canDelete) {
    res.status(403).json({ error: 'Недостаточно прав для удаления этого сообщения' });
    return;
  }

  db.prepare('DELETE FROM messages WHERE id = ?').run(msgId);
  if (msg.file_id) deleteOrphanFile(msg.file_id);

  const memberIds = getChatMemberIds(msg.chat_id);
  broadcastToUsers(memberIds, { type: 'message:deleted', chatId: msg.chat_id, messageId: msgId });
  res.json({ ok: true });
});

app.post('/api/messages/:id/reactions', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const msgId = Number(req.params.id);
  const emoji = String(req.body?.emoji || '').trim();
  if (!emoji || emoji.length > 16) {
    res.status(400).json({ error: 'Некорректная реакция' });
    return;
  }

  const msg = db.prepare('SELECT id, chat_id FROM messages WHERE id = ?').get(msgId) as
    | { id: number; chat_id: string }
    | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Сообщение не найдено' });
    return;
  }
  const member = db
    .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(msg.chat_id, userId);
  if (!member) {
    res.status(403).json({ error: 'Нет доступа' });
    return;
  }

  const exists = db
    .prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .get(msgId, userId, emoji);

  if (exists) {
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
      msgId,
      userId,
      emoji
    );
  } else {
    db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
      msgId,
      userId,
      emoji,
      Date.now()
    );
  }

  const memberIds = getChatMemberIds(msg.chat_id);
  for (const uid of memberIds) {
    const reactions = getReactionsMap([msgId], uid).get(msgId) || [];
    broadcastToUsers([uid], {
      type: 'message:reaction',
      chatId: msg.chat_id,
      messageId: msgId,
      reactions,
    });
  }

  res.json({ reactions: getReactionsMap([msgId], userId).get(msgId) || [] });
});

app.post('/api/chats/:chatId/read', requireAuth, (req: AuthedRequest, res) => {
  const userId = req.user!.id;
  const chatId = String(req.params.chatId);
  const messageId = Number(req.body?.messageId || 0);
  if (!Number.isFinite(messageId) || messageId <= 0) {
    res.json({ ok: true });
    return;
  }
  const member = db
    .prepare('SELECT last_read_message_id FROM chat_members WHERE chat_id = ? AND user_id = ?')
    .get(chatId, userId) as { last_read_message_id: number } | undefined;
  if (!member) {
    res.status(403).json({ error: 'Нет доступа' });
    return;
  }

  if (messageId > member.last_read_message_id) {
    db.prepare('UPDATE chat_members SET last_read_message_id = ? WHERE chat_id = ? AND user_id = ?').run(
      messageId,
      chatId,
      userId
    );
    const memberIds = getChatMemberIds(chatId);
    broadcastToUsers(memberIds, { type: 'chat:read', chatId, userId, messageId });
  }
  res.json({ ok: true });
});

// ---------- Structured File Upload & Range Streaming ----------
const uploadFields = upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'thumb', maxCount: 1 },
]);

app.post('/api/files/upload', requireAuth, uploadFields, (req: AuthedRequest, res) => {
  const filesMap = req.files as Record<string, Express.Multer.File[]> | undefined;
  const file = filesMap?.file?.[0];
  const thumbFile = filesMap?.thumb?.[0];
  if (!file) {
    if (thumbFile?.path && fs.existsSync(thumbFile.path)) {
      try { fs.unlinkSync(thumbFile.path); } catch { /* ignore */ }
    }
    res.status(400).json({ error: 'Файл не передан' });
    return;
  }

  try {
    const requestedCat = String(req.body?.category || '');
    const mime = (file.mimetype || 'application/octet-stream').toLowerCase();
    let category: FileCategory = 'files';

    if (requestedCat === 'avatars' && mime.startsWith('image/')) {
      category = 'avatars';
    } else if (requestedCat === 'voice' || mime.startsWith('audio/')) {
      category = 'voice';
    } else if (requestedCat === 'video' || mime.startsWith('video/')) {
      category = 'video';
    } else if (requestedCat === 'images' || mime.startsWith('image/')) {
      category = 'images';
    } else {
      category = 'files';
    }

    // Block dangerous active HTML/SVG inline script uploads as images
    const ext = sanitizeExtension(file.originalname, mime);
    const safeMime = mime === 'image/svg+xml' || mime === 'text/html' ? 'application/octet-stream' : mime;

    const { fileId, relPath, absPath } = buildStructuredRelativePath(category, ext, req.user!.id);
    fs.renameSync(file.path, absPath);

    let thumbRelPath: string | null = null;
    if (thumbFile && (category === 'images' || category === 'video')) {
      try {
        const thumbExt = sanitizeExtension(thumbFile.originalname, (thumbFile.mimetype || 'image/jpeg').toLowerCase());
        const t = buildThumbnailRelativePath(fileId, thumbExt === '.webp' || thumbExt === '.png' ? thumbExt : '.jpg');
        fs.renameSync(thumbFile.path, t.absPath);
        thumbRelPath = t.relPath;
      } catch {
        try { if (thumbFile.path && fs.existsSync(thumbFile.path)) fs.unlinkSync(thumbFile.path); } catch { /* ignore */ }
      }
    } else if (thumbFile?.path && fs.existsSync(thumbFile.path)) {
      try { fs.unlinkSync(thumbFile.path); } catch { /* ignore */ }
    }

    const durationSec = req.body?.durationSec ? Number(req.body.durationSec) : null;
    const width = req.body?.width ? Number(req.body.width) : null;
    const height = req.body?.height ? Number(req.body.height) : null;

    db.prepare(
      `INSERT INTO files (id, uploader_id, category, storage_path, thumb_path, original_name, mime_type, size_bytes, duration_sec, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      fileId,
      req.user!.id,
      category,
      relPath,
      thumbRelPath,
      String(file.originalname || `file${ext}`).slice(0, 200),
      safeMime,
      file.size,
      durationSec && Number.isFinite(durationSec) ? durationSec : null,
      width && Number.isFinite(width) ? Math.round(width) : null,
      height && Number.isFinite(height) ? Math.round(height) : null,
      Date.now()
    );

    const dto = serializeFile(fileId)!;
    res.status(201).json({ file: dto });
  } catch (err) {
    try {
      if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
      if (thumbFile?.path && fs.existsSync(thumbFile.path)) fs.unlinkSync(thumbFile.path);
    } catch {
      // ignore
    }
    res.status(500).json({ error: (err as Error).message || 'Ошибка сохранения файла' });
  }
});

const uploadBase64Parser = express.json({ limit: '25mb' });

app.post('/api/files/upload-base64', requireAuth, uploadBase64Parser, (req: AuthedRequest, res) => {
  try {
    const body = (req.body || {}) as {
      dataBase64?: string;
      thumbBase64?: string;
      fileName?: string;
      mimeType?: string;
      category?: string;
      durationSec?: number | string | null;
      width?: number | string | null;
      height?: number | string | null;
    };

    const rawData = typeof body.dataBase64 === 'string' ? body.dataBase64 : '';
    if (!rawData) {
      res.status(400).json({ error: 'Файл не передан' });
      return;
    }

    const cleanBase64 = rawData.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0) {
      res.status(400).json({ error: 'Пустой файл' });
      return;
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      res.status(413).json({
        error: `Файл превышает лимит ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} МБ`,
      });
      return;
    }

    const requestedCat = String(body.category || '');
    const mime = String(body.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    let category: FileCategory = 'files';

    if (requestedCat === 'avatars' && mime.startsWith('image/')) {
      category = 'avatars';
    } else if (requestedCat === 'voice' || mime.startsWith('audio/')) {
      category = 'voice';
    } else if (requestedCat === 'video' || mime.startsWith('video/')) {
      category = 'video';
    } else if (requestedCat === 'images' || mime.startsWith('image/')) {
      category = 'images';
    } else {
      category = 'files';
    }

    const fileName = String(body.fileName || 'file').slice(0, 200);
    const ext = sanitizeExtension(fileName, mime);
    const safeMime = mime === 'image/svg+xml' || mime === 'text/html' ? 'application/octet-stream' : mime;

    const { fileId, relPath, absPath } = buildStructuredRelativePath(category, ext, req.user!.id);
    fs.writeFileSync(absPath, buffer);

    let thumbRelPath: string | null = null;
    if (typeof body.thumbBase64 === 'string' && body.thumbBase64 && (category === 'images' || category === 'video')) {
      try {
        const cleanThumb = body.thumbBase64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
        const thumbBuf = Buffer.from(cleanThumb, 'base64');
        if (thumbBuf.length > 0 && thumbBuf.length <= 2 * 1024 * 1024) {
          const t = buildThumbnailRelativePath(fileId, '.jpg');
          fs.writeFileSync(t.absPath, thumbBuf);
          thumbRelPath = t.relPath;
        }
      } catch {
        // ignore thumbnail write failure
      }
    }

    const durationSec = body.durationSec != null && body.durationSec !== '' ? Number(body.durationSec) : null;
    const width = body.width != null && body.width !== '' ? Number(body.width) : null;
    const height = body.height != null && body.height !== '' ? Number(body.height) : null;

    db.prepare(
      `INSERT INTO files (id, uploader_id, category, storage_path, thumb_path, original_name, mime_type, size_bytes, duration_sec, width, height, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      fileId,
      req.user!.id,
      category,
      relPath,
      thumbRelPath,
      String(fileName || `file${ext}`).slice(0, 200),
      safeMime,
      buffer.length,
      durationSec && Number.isFinite(durationSec) ? durationSec : null,
      width && Number.isFinite(width) ? Math.round(width) : null,
      height && Number.isFinite(height) ? Math.round(height) : null,
      Date.now()
    );

    const dto = serializeFile(fileId)!;
    res.status(201).json({ file: dto });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message || 'Ошибка сохранения файла' });
  }
});

app.get('/api/files/:id', (req: AuthedRequest, res) => {
  const fileId = String(req.params.id);
  const sigValid = verifyFileSig(fileId, req.query.exp, req.query.sig);
  if (!sigValid) {
    const { token } = extractToken(req);
    const user = getUserByToken(token);
    if (!user) {
      res.status(401).json({ error: 'Требуется авторизация' });
      return;
    }
  }

  const row = db
    .prepare('SELECT id, category, storage_path, thumb_path, original_name, mime_type, size_bytes FROM files WHERE id = ?')
    .get(fileId) as
    | {
        id: string;
        category: FileCategory;
        storage_path: string;
        thumb_path: string | null;
        original_name: string;
        mime_type: string;
        size_bytes: number;
      }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Файл не найден' });
    return;
  }

  const wantThumb = req.query.thumb === '1' && Boolean(row.thumb_path);
  let targetRelPath = row.storage_path;
  let targetMime = row.mime_type || 'application/octet-stream';
  if (wantThumb && row.thumb_path) {
    try {
      const candidate = resolveSafeDataPath(row.thumb_path);
      if (fs.existsSync(candidate)) {
        targetRelPath = row.thumb_path;
        targetMime = row.thumb_path.endsWith('.webp')
          ? 'image/webp'
          : row.thumb_path.endsWith('.png')
            ? 'image/png'
            : 'image/jpeg';
      }
    } catch {
      // fallback to full file
    }
  }

  let absPath: string;
  try {
    absPath = resolveSafeDataPath(targetRelPath);
  } catch {
    res.status(400).json({ error: 'Некорректный путь' });
    return;
  }

  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Файл отсутствует на диске' });
    return;
  }

  const stat = fs.statSync(absPath);
  const total = stat.size;
  const etag = `"${row.id}-${wantThumb && targetRelPath !== row.storage_path ? 't-' : ''}${total}"`;
  if (req.headers['if-none-match'] === etag) {
    res.status(304).end();
    return;
  }

  res.setHeader('ETag', etag);
  res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', targetMime);

  if (row.category === 'files' || req.query.download === '1') {
    const safeName = encodeURIComponent(row.original_name.replace(/[\r\n"]/g, '_'));
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${safeName}`);
  }

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (start > end || start >= total) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(absPath, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', String(total));
  fs.createReadStream(absPath).pipe(res);
});

// Error handler for Multer / JSON
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    res.status(413).json({
      error:
        err.code === 'LIMIT_FILE_SIZE'
          ? `Файл превышает лимит ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))} МБ`
          : err.message,
    });
    return;
  }
  res.status(500).json({ error: err.message || 'Внутренняя ошибка сервера' });
});

// ---------- HTTP + WebSocket Server ----------
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  try {
    const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else if (process.env.ENABLE_HMR !== 'true') {
      socket.destroy();
    }
  } catch {
    socket.destroy();
  }
});

function registerSocketUser(ws: WSClient, userId: string): void {
  if (ws.userId === userId) return;
  ws.userId = userId;
  let set = wsClientsByUser.get(userId);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set();
    wsClientsByUser.set(userId, set);
  }
  set.add(ws);
  if (wasOffline) {
    const now = Date.now();
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, userId);
    broadcastAll({ type: 'presence:update', userId, online: true, lastSeenAt: now });
  }
  sendJson(ws, { type: 'auth:ok', userId });
}

wss.on('connection', (ws: WSClient, req) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  // Try cookie auth on upgrade immediately
  const cookies = parseCookies(req.headers.cookie);
  const cookieUser = getUserByToken(cookies[SESSION_COOKIE_NAME] || null);
  if (cookieUser) {
    registerSocketUser(ws, cookieUser.id);
  }

  ws.on('message', (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }

    if (msg.type === 'auth' && typeof msg.token === 'string') {
      const user = getUserByToken(msg.token);
      if (user) {
        registerSocketUser(ws, user.id);
      } else {
        sendJson(ws, { type: 'auth:error' });
        ws.close(4003, 'unauthorized');
      }
      return;
    }

    if (!ws.userId) return;

    if (msg.type === 'typing' && typeof msg.chatId === 'string') {
      const member = db
        .prepare('SELECT 1 FROM chat_members WHERE chat_id = ? AND user_id = ?')
        .get(msg.chatId, ws.userId);
      if (!member) return;
      const memberIds = getChatMemberIds(msg.chatId);
      broadcastToUsers(
        memberIds,
        {
          type: 'typing',
          chatId: msg.chatId,
          userId: ws.userId,
          isTyping: Boolean(msg.isTyping),
          kind: typeof msg.kind === 'string' ? msg.kind : 'text',
        },
        ws
      );
    }
  });

  ws.on('close', () => {
    if (!ws.userId) return;
    const set = wsClientsByUser.get(ws.userId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        wsClientsByUser.delete(ws.userId);
        const now = Date.now();
        db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, ws.userId);
        broadcastAll({ type: 'presence:update', userId: ws.userId, online: false, lastSeenAt: now });
      }
    }
  });
});

// Heartbeat interval to drop dead mobile sockets quickly
const heartbeat = setInterval(() => {
  for (const ws of wss.clients as Set<WSClient>) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000);
heartbeat.unref();

// ---------- Frontend Mounting (Vite Dev / Production Static) ----------
async function start(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '7d', index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const enableHmr = process.env.ENABLE_HMR === 'true';
    const disableHmrSocketPlugin = {
      name: 'disable-vite-hmr-socket',
      enforce: 'post' as const,
      transform(code: string, id: string) {
        if (id.replace(/\\/g, '/').includes('/vite/dist/client/client.mjs')) {
          return code
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            )
            .replace(
              'else throw new SendBeforeConnectError("invoke was called before connect");',
              'else return;'
            )
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR WebSocket disabled in middleware mode */'
            );
        }
        return null;
      },
    };
    const vite = await createViteServer({
      plugins: enableHmr ? [] : [disableHmrSocketPlugin],
      server: {
        middlewareMode: true,
        hmr: enableHmr ? { server, path: '/__vite_hmr' } : false,
        ws: enableHmr ? { server, path: '/__vite_hmr' } : false,
        watch: enableHmr ? {} : null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Chat server listening on http://0.0.0.0:${PORT} (DATA_DIR=${DATA_DIR})`);
  });
}

start().catch((err) => {
  console.error('Failed to start Chat server:', err);
  process.exit(1);
});
