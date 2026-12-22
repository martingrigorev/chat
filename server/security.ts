import crypto from 'node:crypto';
import QRCode from 'qrcode';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(secret: string, username: string, issuer = 'Chat'): string {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export async function generateQrDataUrl(uri: string): Promise<string> {
  return QRCode.toDataURL(uri, {
    width: 220,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#111827',
      light: '#FFFFFF',
    },
  });
}

function hotp(key: Buffer, counter: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, codeRaw: string, window = 1): boolean {
  const code = codeRaw.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  const key = base32Decode(secret);
  if (key.length < 10) return false;
  const currentStep = Math.floor(Date.now() / 30_000);
  const codeBuf = Buffer.from(code, 'utf8');
  let valid = false;
  for (let delta = -window; delta <= window; delta++) {
    const candidate = Buffer.from(hotp(key, currentStep + delta), 'utf8');
    if (candidate.length === codeBuf.length && crypto.timingSafeEqual(candidate, codeBuf)) {
      valid = true;
    }
  }
  return valid;
}

// ---------- AES-256-GCM Secret Encryption at Rest ----------
function deriveKey(serverSecret: string): Buffer {
  return crypto.createHash('sha256').update(`totp:${serverSecret}`).digest();
}

export function encryptSecret(plaintext: string, serverSecret: string): string {
  const key = deriveKey(serverSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

export function decryptSecret(payload: string, serverSecret: string): string | null {
  try {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    const key = deriveKey(serverSecret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// ---------- One-Time Recovery / Backup Codes ----------
export function normalizeBackupCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateBackupCodes(count = 8): string[] {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I ambiguity
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j++) {
      raw += chars[bytes[j] % chars.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function hashBackupCode(code: string, serverSecret: string): string {
  const norm = normalizeBackupCode(code);
  return crypto.createHmac('sha256', `backup:${serverSecret}`).update(norm).digest('hex');
}

export function getWebAuthnConfig(req: { headers: Record<string, string | string[] | undefined>; secure?: boolean }): {
  rpName: string;
  rpID: string;
  expectedOrigins: string[];
} {
  const rpName = (process.env.RP_NAME || 'Chat').trim();
  const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost')
    .split(',')[0]
    .trim();
  const hostNoPort = forwardedHost.split(':')[0].toLowerCase() || 'localhost';
  const rpID = (process.env.RP_ID || '').trim().toLowerCase() || hostNoPort;

  const proto = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http'))
    .split(',')[0]
    .trim()
    .toLowerCase();
  const originSet = new Set<string>();
  originSet.add(`${proto}://${forwardedHost}`);

  const publicOrigin = (process.env.PUBLIC_ORIGIN || '').trim().replace(/\/+$/, '');
  if (publicOrigin) originSet.add(publicOrigin);

  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const o of extraOrigins) originSet.add(o);

  return {
    rpName,
    rpID,
    expectedOrigins: Array.from(originSet),
  };
}
