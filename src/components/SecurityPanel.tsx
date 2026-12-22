import React, { useCallback, useEffect, useState } from 'react';
import {
  browserSupportsWebAuthn,
  startRegistration,
} from '@simplewebauthn/browser';
import {
  Check,
  Copy,
  Fingerprint,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { SecurityStatusDTO } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { t, type Lang } from '../lib/i18n';

interface SecurityPanelProps {
  lang: Lang;
}

export const SecurityPanel: React.FC<SecurityPanelProps> = ({ lang }) => {
  const [status, setStatus] = useState<SecurityStatusDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; err?: boolean } | null>(null);

  // 2FA setup state
  const [setupData, setSetupData] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [confirmPass, setConfirmPass] = useState('');

  // Passkey state
  const [deviceName, setDeviceName] = useState(() => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/iPhone|iPad/i.test(ua)) return 'iPhone / iPad';
    if (/Android/i.test(ua)) return 'Android';
    if (/Mac/i.test(ua)) return 'Mac';
    if (/Windows/i.test(ua)) return 'Windows';
    return 'Device';
  });

  const webAuthnSupported =
    typeof window !== 'undefined' && window.isSecureContext && browserSupportsWebAuthn();

  const syncPasskeyFlag = (next: SecurityStatusDTO) => {
    try {
      if (next.passkeys && next.passkeys.length > 0) {
        localStorage.setItem('chat_has_passkey', '1');
      } else {
        localStorage.removeItem('chat_has_passkey');
      }
    } catch {
      // ignore
    }
  };

  const loadStatus = useCallback(async () => {
    try {
      const data = await apiFetch<SecurityStatusDTO>('/api/security/status');
      setStatus(data);
      syncPasskeyFlag(data);
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleStart2FA = async () => {
    setBusy(true);
    setNotice(null);
    setBackupCodes(null);
    try {
      const res = await apiFetch<{ secret: string; qrDataUrl: string }>('/api/security/2fa/setup', {
        method: 'POST',
      });
      setSetupData(res);
      setTotpCode('');
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleEnable2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; backupCodes: string[]; status: SecurityStatusDTO }>(
        '/api/security/2fa/enable',
        {
          method: 'POST',
          body: JSON.stringify({ code: totpCode.trim() }),
        }
      );
      setStatus(res.status);
      setBackupCodes(res.backupCodes);
      setSetupData(null);
      setTotpCode('');
      setNotice({ text: t(lang, 'saved') });
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable2FA = async () => {
    if (!confirmPass) {
      setNotice({ text: t(lang, 'passRequired'), err: true });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; status: SecurityStatusDTO }>(
        '/api/security/2fa/disable',
        {
          method: 'POST',
          body: JSON.stringify({ password: confirmPass }),
        }
      );
      setStatus(res.status);
      setBackupCodes(null);
      setConfirmPass('');
      setNotice({ text: t(lang, 'saved') });
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleRegenBackupCodes = async () => {
    if (!confirmPass) {
      setNotice({ text: t(lang, 'passRequired'), err: true });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; backupCodes: string[]; status: SecurityStatusDTO }>(
        '/api/security/2fa/backup-codes',
        {
          method: 'POST',
          body: JSON.stringify({ password: confirmPass }),
        }
      );
      setStatus(res.status);
      setBackupCodes(res.backupCodes);
      setConfirmPass('');
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleAddPasskey = async () => {
    if (!webAuthnSupported) {
      setNotice({ text: t(lang, 'passkeyUnsupported'), err: true });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const optRes = await apiFetch<{ challengeId: string; options: Parameters<typeof startRegistration>[0]['optionsJSON'] }>(
        '/api/security/passkeys/register/options',
        { method: 'POST' }
      );
      const cred = await startRegistration({ optionsJSON: optRes.options });
      const verifyRes = await apiFetch<{ ok: boolean; status: SecurityStatusDTO }>(
        '/api/security/passkeys/register/verify',
        {
          method: 'POST',
          body: JSON.stringify({
            challengeId: optRes.challengeId,
            deviceName: deviceName.trim() || 'Device',
            response: cred,
          }),
        }
      );
      setStatus(verifyRes.status);
      syncPasskeyFlag(verifyRes.status);
      setNotice({ text: t(lang, 'saved') });
    } catch (err) {
      const msg = (err as Error).message || 'Error';
      if (!/abort|cancel/i.test(msg)) {
        setNotice({ text: msg, err: true });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; status: SecurityStatusDTO }>(
        `/api/security/passkeys/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      setStatus(res.status);
      syncPasskeyFlag(res.status);
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--accent)' }} />
      </div>
    );
  }

  return (
    <div className="space-y-3.5">
      {/* TOTP 2FA Section */}
      <div
        className="rounded-2xl border p-3.5 space-y-2.5"
        style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: status?.totpEnabled ? 'var(--success)' : 'var(--text-secondary)' }}
            />
            <span>{t(lang, 'twoFa')}</span>
          </div>
          <span
            className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
            style={{
              backgroundColor: status?.totpEnabled
                ? 'color-mix(in srgb, var(--success) 16%, transparent)'
                : 'var(--bg-modal)',
              color: status?.totpEnabled ? 'var(--success)' : 'var(--text-muted)',
            }}
          >
            {status?.totpEnabled ? t(lang, 'enabled') : t(lang, 'disabled')}
          </span>
        </div>

        {!status?.totpEnabled && !setupData && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleStart2FA()}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t(lang, 'twoFaEnable')}
          </button>
        )}

        {setupData && (
          <form onSubmit={handleEnable2FA} className="space-y-2.5 pt-1">
            <div className="text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
              {t(lang, 'scanQr')}
            </div>
            <div className="flex justify-center">
              <div className="rounded-2xl bg-white p-2 shadow-sm">
                <img src={setupData.qrDataUrl} alt="2FA QR" className="h-36 w-36 block" />
              </div>
            </div>
            <div
              className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)' }}
            >
              <span className="text-[11px] font-mono-num truncate select-all">
                {setupData.secret}
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(setupData.secret);
                  setCopiedKey(true);
                  setTimeout(() => setCopiedKey(false), 1500);
                }}
                className="shrink-0 p-1"
                style={{ color: 'var(--accent)' }}
                title={t(lang, 'copy')}
              >
                {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                className="flex-1 rounded-xl border px-3 py-2 text-center text-sm font-mono-num tracking-widest outline-none"
                style={{
                  backgroundColor: 'var(--bg-modal)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="submit"
                disabled={busy || totpCode.length !== 6}
                className="rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
              >
                {t(lang, 'verify')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setSetupData(null);
                setTotpCode('');
              }}
              className="w-full text-center text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {t(lang, 'cancel')}
            </button>
          </form>
        )}

        {status?.totpEnabled && (
          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
              <span>{t(lang, 'backupCodes')}</span>
              <span className="font-mono-num font-semibold" style={{ color: 'var(--text-primary)' }}>
                {status.backupCodesLeft}
              </span>
            </div>
            <input
              type="password"
              value={confirmPass}
              onChange={(e) => setConfirmPass(e.target.value)}
              placeholder={t(lang, 'currentPass')}
              className="w-full rounded-xl border px-3 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--bg-modal)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRegenBackupCodes()}
                className="flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-xs font-medium disabled:opacity-50"
                style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)' }}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t(lang, 'regenerate')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDisable2FA()}
                className="rounded-xl py-1.5 text-xs font-semibold disabled:opacity-50"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--danger) 14%, transparent)',
                  color: 'var(--danger)',
                }}
              >
                {t(lang, 'twoFaDisable')}
              </button>
            </div>
          </div>
        )}

        {backupCodes && (
          <div
            className="rounded-xl border p-2.5 space-y-2"
            style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--warning)' }}
          >
            <div className="flex items-center justify-between gap-2 text-[11px] font-medium" style={{ color: 'var(--warning)' }}>
              <span>{t(lang, 'saveBackupHint')}</span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(backupCodes.join('\n'));
                  setCopiedCodes(true);
                  setTimeout(() => setCopiedCodes(false), 1500);
                }}
                className="flex items-center gap-1 font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                {copiedCodes ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {copiedCodes ? t(lang, 'copied') : t(lang, 'copy')}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-mono-num text-xs">
              {backupCodes.map((c) => (
                <div
                  key={c}
                  className="rounded-lg px-2 py-1 text-center select-all"
                  style={{ backgroundColor: 'var(--bg-input)' }}
                >
                  {c}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Passkeys / Fingerprint Section */}
      <div
        className="rounded-2xl border p-3.5 space-y-2.5"
        style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Fingerprint className="h-4 w-4" style={{ color: 'var(--accent)' }} />
            <span>{t(lang, 'passkeys')}</span>
          </div>
          <span className="text-xs font-mono-num" style={{ color: 'var(--text-muted)' }}>
            {status?.passkeys.length || 0}
          </span>
        </div>

        {!webAuthnSupported && (
          <div
            className="rounded-xl px-2.5 py-2 text-[11px] font-medium"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--warning) 14%, transparent)',
              color: 'var(--warning)',
            }}
          >
            {t(lang, 'passkeyUnsupported')}
          </div>
        )}

        <div className="flex gap-2">
          <input
            type="text"
            maxLength={48}
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder={t(lang, 'passkeyName')}
            className="flex-1 rounded-xl border px-3 py-1.5 text-xs outline-none"
            style={{
              backgroundColor: 'var(--bg-modal)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="button"
            disabled={busy || !webAuthnSupported}
            onClick={() => void handleAddPasskey()}
            className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold shrink-0 disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          >
            <KeyRound className="h-3.5 w-3.5" />
            {t(lang, 'add')}
          </button>
        </div>

        {status && status.passkeys.length > 0 ? (
          <div className="space-y-1.5 pt-0.5">
            {status.passkeys.map((pk) => (
              <div
                key={pk.id}
                className="flex items-center justify-between gap-2 rounded-xl px-2.5 py-2"
                style={{ backgroundColor: 'var(--bg-modal)' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Fingerprint className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold">{pk.deviceName}</div>
                    <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                      {new Date(pk.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeletePasskey(pk.id)}
                  className="p-1.5 rounded-lg disabled:opacity-50"
                  style={{ color: 'var(--danger)' }}
                  title={t(lang, 'delete')}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center text-[11px] py-1" style={{ color: 'var(--text-muted)' }}>
            {t(lang, 'noPasskeys')}
          </div>
        )}
      </div>

      {notice && (
        <div
          className="text-center text-xs font-medium"
          style={{ color: notice.err ? 'var(--danger)' : 'var(--success)' }}
        >
          {notice.text}
        </div>
      )}
    </div>
  );
};
