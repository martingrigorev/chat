import React, { useState } from 'react';
import {
  browserSupportsWebAuthn,
  startAuthentication,
} from '@simplewebauthn/browser';
import { ArrowLeft, Eye, EyeOff, Fingerprint, Globe, Loader2, Server, ShieldCheck } from 'lucide-react';
import type { ThemeId, UserDTO } from '../../shared/types';
import {
  apiFetch,
  getServerBaseUrl,
  normalizeServerUrl,
  setAuthToken,
  setServerBaseUrl,
  testServerConnection,
} from '../lib/api';
import { LANG_LABELS, t, type Lang } from '../lib/i18n';
import { ChatLogo } from './ChatLogo';
import { ThemeSelector } from './ThemeSelector';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthScreenProps {
  needsAdminSetup: boolean;
  theme: ThemeId;
  onThemeChange: (t: ThemeId) => void;
  lang: Lang;
  onLangChange: (l: Lang) => void;
  onAuthenticated: (user: UserDTO, token: string) => void;
  onStatusRefresh: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  needsAdminSetup,
  theme,
  onThemeChange,
  lang,
  onLangChange,
  onAuthenticated,
  onStatusRefresh,
}) => {
  const [username, setUsername] = useState(needsAdminSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsAdminSetup ? 'Admin' : '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showServerBox, setShowServerBox] = useState(false);
  const [serverUrl, setServerUrl] = useState(getServerBaseUrl());
  const [serverChecking, setServerChecking] = useState(false);
  const [serverStatus, setServerStatus] = useState<{ text: string; err?: boolean } | null>(null);
  const [hasDevicePasskey, setHasDevicePasskey] = useState(() => {
    try {
      return localStorage.getItem('chat_has_passkey') === '1';
    } catch {
      return false;
    }
  });

  // 2FA challenge step
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [useBackupMode, setUseBackupMode] = useState(false);

  const webAuthnAvailable =
    typeof window !== 'undefined' && window.isSecureContext && browserSupportsWebAuthn();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mfaToken) {
        const res = await apiFetch<{ token: string; user: UserDTO }>('/api/auth/2fa/verify', {
          method: 'POST',
          body: JSON.stringify({ mfaToken, code: mfaCode.trim() }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
        return;
      }

      const endpoint = needsAdminSetup ? '/api/auth/setup-admin' : '/api/auth/login';
      const body = needsAdminSetup
        ? { username: username.trim(), displayName: displayName.trim(), password }
        : { username: username.trim(), password };
      const res = await apiFetch<{
        token?: string;
        user?: UserDTO;
        mfaRequired?: boolean;
        mfaToken?: string;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      if (res.mfaRequired && res.mfaToken) {
        setMfaToken(res.mfaToken);
        setMfaCode('');
        setUseBackupMode(false);
        return;
      }

      if (res.token && res.user) {
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError((err as Error).message || 'Error');
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeyLogin = async () => {
    if (!webAuthnAvailable) {
      setError(t(lang, 'passkeyUnsupported'));
      return;
    }
    setError('');
    setBusy(true);
    try {
      const optRes = await apiFetch<{
        challengeId: string;
        options: Parameters<typeof startAuthentication>[0]['optionsJSON'];
      }>('/api/auth/passkey/options', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim() || undefined }),
      });
      const assertion = await startAuthentication({ optionsJSON: optRes.options });
      const res = await apiFetch<{ token: string; user: UserDTO }>('/api/auth/passkey/verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId: optRes.challengeId,
          response: assertion,
        }),
      });
      try {
        localStorage.setItem('chat_has_passkey', '1');
      } catch {
        // ignore
      }
      setHasDevicePasskey(true);
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      const msg = (err as Error).message || 'Error';
      if (!/abort|cancel/i.test(msg)) {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveServer = async () => {
    setServerStatus(null);
    const trimmed = serverUrl.trim();
    if (!trimmed) {
      setServerBaseUrl('');
      window.chatDesktop?.setServerUrl?.('');
      setShowServerBox(false);
      onStatusRefresh();
      return;
    }

    const normalized = normalizeServerUrl(trimmed);
    setServerUrl(normalized);
    setServerChecking(true);
    try {
      const check = await testServerConnection(normalized);
      if (!check.ok) {
        setServerStatus({ text: check.error || 'Failed to connect', err: true });
        return;
      }
      setServerBaseUrl(check.normalizedUrl);
      window.chatDesktop?.setServerUrl?.(check.normalizedUrl);
      setServerStatus({ text: check.normalizedUrl });
      setShowServerBox(false);
      setError('');
      onStatusRefresh();
    } finally {
      setServerChecking(false);
    }
  };

  return (
    <div className="relative flex min-h-full w-full flex-col items-center justify-center chat-wallpaper px-4 pt-16 pb-8 overflow-y-auto">
      <div
        className="fixed z-20 flex items-center gap-1 rounded-2xl border px-1.5 py-1 shadow-sm"
        style={{
          top: 'max(0.75rem, calc(env(safe-area-inset-top) + 0.6rem))',
          right: 'max(0.75rem, env(safe-area-inset-right))',
          backgroundColor: 'var(--bg-header)',
          borderColor: 'var(--border)',
        }}
      >
        <button
          type="button"
          onClick={() => {
            const order: Lang[] = ['ru', 'en', 'es'];
            const next = order[(order.indexOf(lang) + 1) % order.length];
            onLangChange(next);
          }}
          className="relative flex h-8 w-8 items-center justify-center rounded-xl transition-colors"
          style={{ color: 'var(--text-secondary)' }}
          title={`${t(lang, 'language')}: ${LANG_LABELS[lang]}`}
          aria-label={`${t(lang, 'language')}: ${LANG_LABELS[lang]}`}
        >
          <Globe className="h-4 w-4" />
        </button>
        <ThemeSelector theme={theme} onChange={onThemeChange} lang={lang} compact />
        <button
          type="button"
          onClick={() => setShowServerBox((v) => !v)}
          className="flex h-8 w-8 items-center justify-center rounded-xl"
          style={{ color: 'var(--text-secondary)' }}
          title={t(lang, 'server')}
        >
          <Server className="h-4 w-4" />
        </button>
      </div>

      <div
        className="w-full max-w-[360px] rounded-3xl border p-6 sm:p-7 animate-chat-pop"
        style={{
          backgroundColor: 'var(--bg-modal)',
          borderColor: 'var(--border)',
          boxShadow: 'var(--shadow-menu)',
        }}
      >
        <div className="flex flex-col items-center text-center mb-5">
          <ChatLogo size={58} className="mb-3" />
          <h1 className="text-xl font-bold tracking-tight">Chat</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            {mfaToken
              ? t(lang, 'mfaStepTitle')
              : needsAdminSetup
                ? t(lang, 'setupHint')
                : t(lang, 'loginHint')}
          </p>
        </div>

        {showServerBox && (
          <div
            className="mb-4 rounded-2xl border p-3"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)' }}
          >
            <label className="block text-[11px] font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
              {t(lang, 'server')}
            </label>
            <input
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={serverUrl}
              onChange={(e) => {
                setServerUrl(e.target.value);
                setServerStatus(null);
              }}
              placeholder="https://chat.martinbender.netcraze.pro"
              className="w-full min-w-0 rounded-xl border px-3 py-1.5 text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-modal)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            />
            {serverStatus && (
              <div
                className="mt-1.5 text-[11px] font-medium break-words"
                style={{ color: serverStatus.err ? 'var(--danger)' : 'var(--success)' }}
              >
                {serverStatus.text}
              </div>
            )}
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                disabled={serverChecking}
                onClick={() => {
                  setServerUrl('');
                  setServerStatus(null);
                  setServerBaseUrl('');
                  window.chatDesktop?.setServerUrl?.('');
                  setShowServerBox(false);
                  onStatusRefresh();
                }}
                className="rounded-lg px-2.5 py-1 text-xs disabled:opacity-50"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t(lang, 'reset')}
              </button>
              <button
                type="button"
                disabled={serverChecking}
                onClick={() => void handleSaveServer()}
                className="flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
              >
                {serverChecking && <Loader2 className="h-3 w-3 animate-spin" />}
                {t(lang, 'save')}
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mfaToken ? (
            <>
              <div className="flex justify-center py-1">
                <div
                  className="flex h-12 w-12 items-center justify-center rounded-2xl"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <ShieldCheck className="h-6 w-6" />
                </div>
              </div>
              <input
                type="text"
                required
                autoFocus
                autoComplete="one-time-code"
                inputMode={useBackupMode ? 'text' : 'numeric'}
                value={mfaCode}
                onChange={(e) =>
                  setMfaCode(
                    useBackupMode
                      ? e.target.value.toUpperCase().slice(0, 9)
                      : e.target.value.replace(/\D/g, '').slice(0, 6)
                  )
                }
                placeholder={useBackupMode ? 'XXXX-XXXX' : '000000'}
                className="w-full rounded-xl border px-3.5 py-2.5 text-center text-base font-mono-num tracking-widest outline-none"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              />
              <div className="flex items-center justify-between text-xs px-1">
                <button
                  type="button"
                  onClick={() => {
                    setMfaToken(null);
                    setMfaCode('');
                    setError('');
                  }}
                  className="flex items-center gap-1"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t(lang, 'back')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUseBackupMode((v) => !v);
                    setMfaCode('');
                  }}
                  className="font-medium"
                  style={{ color: 'var(--accent)' }}
                >
                  {useBackupMode ? t(lang, 'useTotp') : t(lang, 'useBackup')}
                </button>
              </div>
            </>
          ) : (
            <>
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={t(lang, 'username')}
                className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-input)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              />

              {needsAdminSetup && (
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder={t(lang, 'name')}
                  className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-primary)',
                  }}
                />
              )}

              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete={!needsAdminSetup ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t(lang, 'password')}
                  className="w-full rounded-xl border px-3.5 py-2.5 pr-10 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--bg-input)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1"
                  style={{ color: 'var(--text-muted)' }}
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </>
          )}

          {error && (
            <div
              className="rounded-xl px-3 py-2 text-xs font-medium"
              style={{
                color: 'var(--danger)',
                backgroundColor: 'color-mix(in srgb, var(--danger) 12%, transparent)',
              }}
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {mfaToken
              ? t(lang, 'verify')
              : needsAdminSetup
                ? t(lang, 'create')
                : t(lang, 'signIn')}
          </button>

          {!mfaToken && !needsAdminSetup && hasDevicePasskey && webAuthnAvailable && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePasskeyLogin()}
              className="flex w-full items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition-colors disabled:opacity-60"
              style={{
                backgroundColor: 'var(--bg-input)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <Fingerprint className="h-4 w-4" style={{ color: 'var(--accent)' }} />
              {t(lang, 'passkeyLogin')}
            </button>
          )}
        </form>

        <div className="mt-3 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
          {t(lang, 'session30')}
        </div>

        <div className="mt-3">
          <PWAInstallButton lang={lang} fullWidth />
        </div>
      </div>
    </div>
  );
};
