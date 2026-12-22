import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { DB_PATH, ensureStorageStructure } from './storage.ts';

ensureStorageStructure();

export const db = new Database(DB_PATH);

// Performance & durability tuning for SQLite (great for Synology/Docker SSD or HDD)
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
db.pragma('cache_size = -16000'); // ~16 MB page cache
db.pragma('temp_store = MEMORY');

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin', 'user')),
      avatar_color TEXT NOT NULL,
      avatar_file_id TEXT,
      bio TEXT NOT NULL DEFAULT '',
      last_seen_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      device_name TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      uploader_id TEXT,
      category TEXT NOT NULL CHECK(category IN ('images', 'voice', 'video', 'files', 'avatars')),
      storage_path TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      duration_sec REAL,
      width INTEGER,
      height INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (uploader_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL CHECK(type IN ('direct', 'group')),
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      avatar_color TEXT NOT NULL,
      avatar_file_id TEXT,
      created_by TEXT,
      direct_key TEXT UNIQUE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (avatar_file_id) REFERENCES files(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS chat_members (
      chat_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('owner', 'member')),
      last_read_message_id INTEGER NOT NULL DEFAULT 0,
      muted INTEGER NOT NULL DEFAULT 0,
      joined_at INTEGER NOT NULL,
      PRIMARY KEY (chat_id, user_id),
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      sender_id TEXT,
      type TEXT NOT NULL CHECK(type IN ('text', 'image', 'file', 'voice', 'video_note', 'system')),
      text TEXT NOT NULL DEFAULT '',
      reply_to_id INTEGER,
      file_id TEXT,
      created_at INTEGER NOT NULL,
      edited_at INTEGER,
      UNIQUE(sender_id, client_id),
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE SET NULL,
      FOREIGN KEY (reply_to_id) REFERENCES messages(id) ON DELETE SET NULL,
      FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS reactions (
      message_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji),
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_2fa (
      user_id TEXT PRIMARY KEY,
      totp_secret_enc TEXT,
      pending_secret_enc TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      enabled_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS totp_backup_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      public_key TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports TEXT NOT NULL DEFAULT '[]',
      device_name TEXT NOT NULL DEFAULT 'Device',
      created_at INTEGER NOT NULL,
      last_used_at INTEGER,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS auth_challenges (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      kind TEXT NOT NULL CHECK(kind IN ('mfa_login', 'webauthn_reg', 'webauthn_auth')),
      challenge TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON messages(chat_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_chat_members_user ON chat_members(user_id);
    CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions(message_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);
    CREATE INDEX IF NOT EXISTS idx_backup_codes_user ON totp_backup_codes(user_id);
    CREATE INDEX IF NOT EXISTS idx_auth_challenges_expires ON auth_challenges(expires_at);
  `);

  // Safe idempotent migration: thumbnail cache path on files table
  const fileCols = db.prepare('PRAGMA table_info(files)').all() as Array<{ name: string }>;
  if (!fileCols.some((c) => c.name === 'thumb_path')) {
    db.exec('ALTER TABLE files ADD COLUMN thumb_path TEXT');
  }
}

// ---------- Password Hashing (scrypt + random salt + timingSafeEqual) ----------
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const AVATAR_COLORS = [
  '#3390ec',
  '#4fae4e',
  '#e17076',
  '#faa774',
  '#a695e7',
  '#65aadd',
  '#ee7aae',
  '#26b5a5',
  '#f2a65a',
  '#6e8efb',
];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function bootstrapAdminFromEnv(): void {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  const envUser = (process.env.ADMIN_USERNAME?.trim() || 'admin').toLowerCase();
  if (!envPass) return;

  const existing = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE').get(envUser) as
    | { id: string }
    | undefined;
  const now = Date.now();
  const pwHash = hashPassword(envPass);

  if (existing) {
    db.prepare("UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?").run(pwHash, existing.id);
  } else {
    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, role, avatar_color, bio, last_seen_at, created_at)
       VALUES (?, ?, ?, ?, 'admin', ?, '', ?, ?)`
    ).run(crypto.randomUUID(), envUser, 'Администратор', pwHash, pickAvatarColor(envUser), now, now);
  }
}

export function cleanupExpiredSessions(): void {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM auth_challenges WHERE expires_at < ?').run(now);
}

export function ensureGeneralGroupIfMissing(userId: string): void {
  const existing = db.prepare("SELECT id FROM chats WHERE type = 'group' LIMIT 1").get() as { id: string } | undefined;
  if (existing) {
    db.prepare(
      `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
       VALUES (?, ?, 'member', 0, 0, ?)`
    ).run(existing.id, userId, Date.now());
    return;
  }
  const now = Date.now();
  const chatId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO chats (id, type, title, description, avatar_color, created_by, created_at, updated_at)
     VALUES (?, 'group', ?, ?, ?, ?, ?, ?)`
  ).run(chatId, 'Общий чат', 'Общая группа для всех участников', '#3390ec', userId, now, now);

  db.prepare(
    `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
     VALUES (?, ?, 'owner', 0, 0, ?)`
  ).run(chatId, userId, now);

  // Add all existing users
  const allUsers = db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;
  const insertMember = db.prepare(
    `INSERT OR IGNORE INTO chat_members (chat_id, user_id, role, last_read_message_id, muted, joined_at)
     VALUES (?, ?, 'member', 0, 0, ?)`
  );
  for (const u of allUsers) {
    insertMember.run(chatId, u.id, now);
  }

  db.prepare(
    `INSERT INTO messages (client_id, chat_id, sender_id, type, text, created_at)
     VALUES (?, ?, ?, 'system', ?, ?)`
  ).run(crypto.randomUUID(), chatId, userId, 'Добро пожаловать в Chat! Все участники видят друг друга и могут создавать личные и групповые чаты.', now);
}
