import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Camera,
  Check,
  Folder,
  HardDrive,
  Loader2,
  Server,
  Shield,
  Trash2,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ChatDTO, StorageStatsDTO, ThemeId, UserDTO, UserRole } from '../../shared/types';
import {
  apiFetch,
  getServerBaseUrl,
  normalizeServerUrl,
  setServerBaseUrl,
  testServerConnection,
  uploadFileWithProgress,
} from '../lib/api';
import { formatBytes, formatLastSeen } from '../lib/format';
import { LANG_NAMES, t, type Lang } from '../lib/i18n';
import {
  isSoundEnabled,
  playNotificationSound,
  requestNotificationPermission,
  setSoundEnabled,
} from '../lib/notifications';
import {
  FONT_OPTIONS,
  FONT_SIZES,
  UI_SCALES,
  type AppSettings,
  type FontFamilyId,
  type FontSizePx,
  type UiScalePct,
} from '../lib/settings';
import { THEMES } from '../lib/themes';
import { Avatar } from './ChatLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { SecurityPanel } from './SecurityPanel';

const ModalShell: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({
  title,
  onClose,
  children,
  wide = false,
}) => (
  <div
    onClick={onClose}
    className="fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
  >
    <div
      onClick={(e) => e.stopPropagation()}
      className={`flex max-h-[88dvh] w-full flex-col rounded-3xl border overflow-hidden animate-chat-pop ${
        wide ? 'max-w-xl' : 'max-w-md'
      }`}
      style={{
        backgroundColor: 'var(--bg-modal)',
        borderColor: 'var(--border)',
        boxShadow: 'var(--shadow-menu)',
        color: 'var(--text-primary)',
      }}
    >
      <div
        className="flex items-center justify-between border-b px-5 py-3 shrink-0"
        style={{ borderColor: 'var(--border)' }}
      >
        <h2 className="text-base font-semibold truncate">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          className="flex h-8 w-8 items-center justify-center rounded-xl"
          style={{ color: 'var(--text-secondary)' }}
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto overflow-x-hidden chat-scroll p-4 sm:p-5">{children}</div>
    </div>
  </div>
);

const ToggleRow: React.FC<{
  label: string;
  value: boolean;
  lang: Lang;
  icon?: React.ReactNode;
  onToggle: () => void;
}> = ({ label, value, lang, icon, onToggle }) => (
  <button
    type="button"
    onClick={onToggle}
    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm"
    style={{ backgroundColor: 'var(--bg-input)' }}
  >
    <span className="flex items-center gap-2.5 truncate">
      {icon}
      <span className="truncate">{label}</span>
    </span>
    <span className="text-xs font-semibold shrink-0" style={{ color: value ? 'var(--accent)' : 'var(--text-muted)' }}>
      {value ? t(lang, 'on') : t(lang, 'off')}
    </span>
  </button>
);

/* ===== New Group Modal ===== */
export const NewGroupModal: React.FC<{
  users: UserDTO[];
  me: UserDTO;
  lang: Lang;
  onClose: () => void;
  onCreated: (chat: ChatDTO) => void;
}> = ({ users, me, lang, onClose, onCreated }) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const otherUsers = users.filter((u) => u.id !== me.id);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch<{ chat: ChatDTO }>('/api/chats/group', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          memberIds: Array.from(selected),
        }),
      });
      onCreated(res.chat);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell title={t(lang, 'newGroup')} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <input
          type="text"
          required
          maxLength={80}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t(lang, 'groupTitle')}
          className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
        />
        <input
          type="text"
          maxLength={200}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder={t(lang, 'groupDesc')}
          className="w-full rounded-xl border px-3.5 py-2.5 text-sm outline-none"
          style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
        />

        <div>
          <div className="mb-1.5 flex items-center justify-between text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            <span>{t(lang, 'members')} ({selected.size})</span>
            {otherUsers.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelected(selected.size === otherUsers.length ? new Set() : new Set(otherUsers.map((u) => u.id)))
                }
                style={{ color: 'var(--accent)' }}
              >
                {selected.size === otherUsers.length ? t(lang, 'clearAll') : t(lang, 'selectAll')}
              </button>
            )}
          </div>
          <div className="space-y-1 max-h-52 overflow-y-auto chat-scroll">
            {otherUsers.map((u) => {
              const isSel = selected.has(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => toggle(u.id)}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left"
                  style={{ backgroundColor: isSel ? 'var(--accent-soft)' : 'transparent' }}
                >
                  <Avatar name={u.displayName} color={u.avatarColor} src={u.avatarUrl} size={34} online={u.online} />
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-sm font-medium">{u.displayName}</div>
                    <div className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>@{u.username}</div>
                  </div>
                  <div
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border"
                    style={{
                      borderColor: isSel ? 'var(--accent)' : 'var(--border)',
                      backgroundColor: isSel ? 'var(--accent)' : 'transparent',
                      color: 'var(--text-on-accent)',
                    }}
                  >
                    {isSel && <Check className="h-3 w-3" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {error && <div className="text-xs font-medium" style={{ color: 'var(--danger)' }}>{error}</div>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {t(lang, 'cancel')}
          </button>
          <button
            type="submit"
            disabled={busy || !title.trim()}
            className="flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {t(lang, 'create')}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ===== Chat Info Modal (with Group Avatar Upload/Remove) ===== */
export const ChatInfoModal: React.FC<{
  chat: ChatDTO;
  users: UserDTO[];
  me: UserDTO;
  lang: Lang;
  onClose: () => void;
  onUpdated: (chat: ChatDTO) => void;
  onClearChat: (chatId: string) => void;
  onDeleteChat: (chatId: string) => void;
}> = ({ chat, users, me, lang, onClose, onUpdated, onClearChat, onDeleteChat }) => {
  const isOwner = chat.members.some((m) => m.userId === me.id && m.role === 'owner');
  const canManage = chat.type === 'group' && (isOwner || me.role === 'admin');
  const canClear = chat.type === 'direct' || canManage;

  const [title, setTitle] = useState(chat.title);
  const [desc, setDesc] = useState(chat.description);
  const [busy, setBusy] = useState(false);
  const avatarRef = useRef<HTMLInputElement>(null);

  const memberIds = new Set(chat.members.map((m) => m.userId));
  const addable = users.filter((u) => !memberIds.has(u.id));

  const saveMeta = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ chat: ChatDTO }>(`/api/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: title.trim(), description: desc.trim() }),
      });
      onUpdated(res.chat);
    } finally {
      setBusy(false);
    }
  };

  const handleGroupAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadFileWithProgress<{ file: { id: string } }>(file, file.name, { category: 'avatars' });
      const res = await apiFetch<{ chat: ChatDTO }>(`/api/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ avatarFileId: up.file.id }),
      });
      onUpdated(res.chat);
    } finally {
      setBusy(false);
    }
  };

  const removeGroupAvatar = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ chat: ChatDTO }>(`/api/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ avatarFileId: null }),
      });
      onUpdated(res.chat);
    } finally {
      setBusy(false);
    }
  };

  const addMember = async (uid: string) => {
    const res = await apiFetch<{ chat: ChatDTO }>(`/api/chats/${chat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ addMemberIds: [uid] }),
    });
    onUpdated(res.chat);
  };

  const removeMember = async (uid: string) => {
    const res = await apiFetch<{ chat: ChatDTO }>(`/api/chats/${chat.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ removeMemberId: uid }),
    });
    onUpdated(res.chat);
  };

  return (
    <ModalShell title={chat.type === 'group' ? t(lang, 'groupInfo') : t(lang, 'userInfo')} onClose={onClose}>
      <div className="flex flex-col items-center text-center mb-4">
        <div className="relative">
          <Avatar
            name={chat.title}
            color={chat.avatarColor}
            src={chat.avatarUrl}
            size={72}
            online={chat.peerUser?.online}
          />
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => avatarRef.current?.click()}
                className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--text-on-accent)',
                  borderColor: 'var(--bg-modal)',
                }}
                title={t(lang, 'changePhoto')}
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
              <input ref={avatarRef} type="file" accept="image/*" className="hidden" onChange={handleGroupAvatar} />
            </>
          )}
        </div>
        <h3 className="mt-2.5 text-lg font-semibold">{chat.title}</h3>
        <div className="text-xs" style={{ color: 'var(--text-secondary)' }}>
          {chat.type === 'group'
            ? `${chat.members.length}`
            : chat.peerUser
              ? `${formatLastSeen(chat.peerUser.online, chat.peerUser.lastSeenAt, lang)} · @${chat.peerUser.username}`
              : ''}
        </div>
        {canManage && chat.avatarUrl && (
          <button
            type="button"
            onClick={() => void removeGroupAvatar()}
            className="mt-1.5 text-xs"
            style={{ color: 'var(--danger)' }}
          >
            {t(lang, 'removePhoto')}
          </button>
        )}
        {chat.type === 'direct' && chat.peerUser?.bio && (
          <p className="mt-2 text-xs" style={{ color: 'var(--text-secondary)' }}>{chat.peerUser.bio}</p>
        )}
      </div>

      {canManage && (
        <div className="mb-4 space-y-2 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t(lang, 'groupTitle')}
            className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
          />
          <input
            type="text"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder={t(lang, 'groupDesc')}
            className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            disabled={busy || !title.trim()}
            onClick={() => void saveMeta()}
            className="rounded-xl px-4 py-1.5 text-xs font-semibold"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          >
            {t(lang, 'save')}
          </button>
        </div>
      )}

      {chat.type === 'group' && (
        <div className="mb-4 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
            <Users className="h-3.5 w-3.5" />
            {t(lang, 'members')} ({chat.members.length})
          </div>
          <div className="space-y-1 max-h-44 overflow-y-auto chat-scroll">
            {chat.members.map((m) => (
              <div key={m.userId} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
                <Avatar name={m.displayName} color={m.avatarColor} src={m.avatarUrl} size={32} online={m.online} />
                <div className="flex-1 min-w-0">
                  <div className="truncate text-sm font-medium">
                    {m.displayName}
                    {m.role === 'owner' && (
                      <span className="ml-1.5 text-[11px] font-normal" style={{ color: 'var(--accent)' }}>
                        {t(lang, 'owner')}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {formatLastSeen(m.online, m.lastSeenAt, lang)}
                  </div>
                </div>
                {canManage && m.userId !== me.id && (
                  <button
                    type="button"
                    onClick={() => void removeMember(m.userId)}
                    className="rounded-lg px-2 py-1 text-xs"
                    style={{ color: 'var(--danger)' }}
                  >
                    {t(lang, 'delete')}
                  </button>
                )}
              </div>
            ))}
          </div>

          {canManage && addable.length > 0 && (
            <div className="mt-3 pt-3 border-t flex flex-wrap gap-1.5" style={{ borderColor: 'var(--border)' }}>
              {addable.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => void addMember(u.id)}
                  className="flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-medium"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-input)' }}
                >
                  <UserPlus className="h-3 w-3" style={{ color: 'var(--accent)' }} />
                  {u.displayName}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2 border-t pt-4" style={{ borderColor: 'var(--border)' }}>
        {canClear && (
          <button
            type="button"
            onClick={() => onClearChat(chat.id)}
            className="flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-medium"
            style={{ borderColor: 'var(--border)', color: 'var(--danger)' }}
          >
            <Trash2 className="h-4 w-4" />
            {t(lang, 'clearChat')}
          </button>
        )}
        {(chat.type === 'direct' || canManage) && (
          <button
            type="button"
            onClick={() => onDeleteChat(chat.id)}
            className="flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium"
            style={{ backgroundColor: 'color-mix(in srgb, var(--danger) 14%, transparent)', color: 'var(--danger)' }}
          >
            {chat.type === 'group' ? t(lang, 'deleteGroup') : t(lang, 'deleteChat')}
          </button>
        )}
      </div>
    </ModalShell>
  );
};

/* ===== Unified Settings Modal (Profile / Chat / Appearance + Font + Scale + Language) ===== */
export const ProfileModal: React.FC<{
  me: UserDTO;
  theme: ThemeId;
  onThemeChange: (theme: ThemeId) => void;
  settings: AppSettings;
  onSettingsChange: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onUpdated: (user: UserDTO) => void;
  onLogout: () => void;
}> = ({ me, theme, onThemeChange, settings, onSettingsChange, onClose, onUpdated, onLogout }) => {
  const lang = settings.language;
  const [tab, setTab] = useState<'profile' | 'chat' | 'look' | 'security'>('profile');

  const [displayName, setDisplayName] = useState(me.displayName);
  const [username, setUsername] = useState(me.username);
  const [bio, setBio] = useState(me.bio || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [sound, setSound] = useState(isSoundEnabled());
  const [notifPerm, setNotifPerm] = useState<string>(
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [serverUrl, setServerUrl] = useState(getServerBaseUrl());
  const [serverChecking, setServerChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; err?: boolean } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const up = await uploadFileWithProgress<{ file: { id: string } }>(file, file.name, { category: 'avatars' });
      const res = await apiFetch<{ user: UserDTO }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ avatarFileId: up.file.id }),
      });
      onUpdated(res.user);
      setNotice({ text: t(lang, 'saved') });
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ user: UserDTO }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ avatarFileId: null }),
      });
      onUpdated(res.user);
      setNotice({ text: t(lang, 'saved') });
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const payload: Record<string, string> = {
        displayName: displayName.trim(),
        username: username.trim().toLowerCase(),
        bio: bio.trim(),
      };
      if (newPassword) {
        payload.currentPassword = currentPassword;
        payload.newPassword = newPassword;
      }
      const res = await apiFetch<{ user: UserDTO }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setNotice({ text: newPassword ? t(lang, 'passChanged') : t(lang, 'saved') });
    } catch (err) {
      setNotice({ text: (err as Error).message, err: true });
    } finally {
      setBusy(false);
    }
  };

  const handleEnableNotifications = async () => {
    const perm = await requestNotificationPermission();
    setNotifPerm(perm);
  };

  return (
    <ModalShell title={t(lang, 'settings')} onClose={onClose}>
      {/* Segmented Tabs */}
      <div className="grid grid-cols-4 gap-1 rounded-xl p-1 mb-4" style={{ backgroundColor: 'var(--bg-input)' }}>
        {(
          [
            { id: 'profile', label: t(lang, 'profile') },
            { id: 'chat', label: t(lang, 'chatSettings') },
            { id: 'look', label: t(lang, 'appearance') },
            { id: 'security', label: t(lang, 'security') },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              setTab(item.id);
              setNotice(null);
            }}
            className="min-w-0 rounded-lg py-1.5 px-1 text-[11px] sm:text-xs font-semibold truncate transition-colors"
            style={{
              backgroundColor: tab === item.id ? 'var(--bg-modal)' : 'transparent',
              color: tab === item.id ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'profile' && (
        <form onSubmit={handleSaveProfile} className="space-y-3">
          <div className="flex flex-col items-center mb-3">
            <div className="relative">
              <Avatar name={me.displayName} color={me.avatarColor} src={me.avatarUrl} size={74} />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border-2"
                style={{
                  backgroundColor: 'var(--accent)',
                  color: 'var(--text-on-accent)',
                  borderColor: 'var(--bg-modal)',
                }}
                title={t(lang, 'changePhoto')}
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
              <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarUpload} />
            </div>
            <div className="mt-2 flex items-center gap-3 text-xs" style={{ color: 'var(--text-secondary)' }}>
              <span>{me.role === 'admin' ? t(lang, 'roleAdmin') : t(lang, 'roleUser')}</span>
              {me.avatarUrl && (
                <button type="button" onClick={() => void handleRemoveAvatar()} style={{ color: 'var(--danger)' }}>
                  {t(lang, 'removePhoto')}
                </button>
              )}
            </div>
          </div>

          <input
            type="text"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={t(lang, 'name')}
            className="w-full rounded-xl border px-3.5 py-2 text-sm outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
          />
          <input
            type="text"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={t(lang, 'username')}
            className="w-full rounded-xl border px-3.5 py-2 text-sm outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
          />
          <input
            type="text"
            maxLength={200}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder={t(lang, 'bio')}
            className="w-full rounded-xl border px-3.5 py-2 text-sm outline-none"
            style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
          />

          <div className="grid grid-cols-2 gap-2 pt-1">
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={t(lang, 'currentPass')}
              className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t(lang, 'newPass')}
              className="w-full rounded-xl border px-3 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--bg-input)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
          >
            {t(lang, 'save')}
          </button>

          {notice && (
            <div className="text-center text-xs font-medium" style={{ color: notice.err ? 'var(--danger)' : 'var(--success)' }}>
              {notice.text}
            </div>
          )}

          <div className="pt-2 border-t flex items-center justify-between text-xs" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
            <span>{t(lang, 'session30')}</span>
            <button type="button" onClick={onLogout} className="font-semibold" style={{ color: 'var(--danger)' }}>
              {t(lang, 'logout')}
            </button>
          </div>
        </form>
      )}

      {tab === 'chat' && (
        <div className="space-y-2.5">
          <ToggleRow
            label={t(lang, 'enterSend')}
            value={settings.enterToSend}
            lang={lang}
            onToggle={() => onSettingsChange({ enterToSend: !settings.enterToSend })}
          />
          <ToggleRow
            label={t(lang, 'compact')}
            value={settings.compactMode}
            lang={lang}
            onToggle={() => onSettingsChange({ compactMode: !settings.compactMode })}
          />
          <ToggleRow
            label={t(lang, 'wallpaper')}
            value={settings.showWallpaper}
            lang={lang}
            onToggle={() => onSettingsChange({ showWallpaper: !settings.showWallpaper })}
          />
          <ToggleRow
            label={t(lang, 'groupAvatars')}
            value={settings.showGroupAvatars}
            lang={lang}
            onToggle={() => onSettingsChange({ showGroupAvatars: !settings.showGroupAvatars })}
          />
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <ToggleRow
                label={t(lang, 'sound')}
                value={sound}
                lang={lang}
                icon={sound ? <Volume2 className="h-4 w-4" style={{ color: 'var(--accent)' }} /> : <VolumeX className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />}
                onToggle={() => {
                  const next = !sound;
                  setSound(next);
                  setSoundEnabled(next);
                  if (next) playNotificationSound({ force: true });
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => playNotificationSound({ force: true })}
              className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-xl transition-opacity hover:opacity-85 active:scale-95"
              style={{ backgroundColor: 'var(--bg-input)', color: 'var(--accent)' }}
              title={t(lang, 'sound')}
              aria-label={t(lang, 'sound')}
            >
              <Volume2 className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleEnableNotifications()}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm"
            style={{ backgroundColor: 'var(--bg-input)' }}
          >
            <span className="flex items-center gap-2.5">
              {notifPerm === 'granted' ? (
                <Bell className="h-4 w-4" style={{ color: 'var(--accent)' }} />
              ) : (
                <BellOff className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
              )}
              {t(lang, 'notifications')}
            </span>
            <span className="text-xs font-semibold" style={{ color: notifPerm === 'granted' ? 'var(--success)' : 'var(--accent)' }}>
              {notifPerm === 'granted' ? t(lang, 'allowed') : notifPerm === 'denied' ? t(lang, 'denied') : t(lang, 'enable')}
            </span>
          </button>

          <div className="rounded-xl p-3" style={{ backgroundColor: 'var(--bg-input)' }}>
            <div className="flex items-center gap-2 text-xs font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              <Server className="h-3.5 w-3.5" />
              {t(lang, 'server')}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={serverUrl}
                onChange={(e) => {
                  setServerUrl(e.target.value);
                  setNotice(null);
                }}
                placeholder="https://chat.example.com"
                className="flex-1 min-w-0 rounded-lg border px-2.5 py-1.5 text-xs outline-none"
                style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              />
              <button
                type="button"
                disabled={serverChecking}
                onClick={async () => {
                  setNotice(null);
                  const trimmed = serverUrl.trim();
                  if (!trimmed) {
                    setServerBaseUrl('');
                    window.chatDesktop?.setServerUrl?.('');
                    setNotice({ text: t(lang, 'saved') });
                    return;
                  }
                  const normalized = normalizeServerUrl(trimmed);
                  setServerUrl(normalized);
                  setServerChecking(true);
                  try {
                    const check = await testServerConnection(normalized);
                    if (!check.ok) {
                      setNotice({ text: check.error || 'Failed to connect', err: true });
                      return;
                    }
                    setServerBaseUrl(check.normalizedUrl);
                    window.chatDesktop?.setServerUrl?.(check.normalizedUrl);
                    setNotice({ text: `${t(lang, 'saved')}: ${check.normalizedUrl}` });
                  } finally {
                    setServerChecking(false);
                  }
                }}
                className="flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
              >
                {serverChecking && <Loader2 className="h-3 w-3 animate-spin" />}
                {t(lang, 'ok')}
              </button>
            </div>
            {notice && tab === 'chat' && (
              <div
                className="mt-1.5 text-[11px] font-medium break-words"
                style={{ color: notice.err ? 'var(--danger)' : 'var(--success)' }}
              >
                {notice.text}
              </div>
            )}
          </div>

          <PWAInstallButton lang={lang} fullWidth />
        </div>
      )}

      {tab === 'look' && (
        <div className="space-y-4">
          {/* Language */}
          <div>
            <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t(lang, 'language')}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['ru', 'en', 'es'] as Lang[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => onSettingsChange({ language: code })}
                  className="rounded-xl border py-2 text-xs font-semibold transition-colors"
                  style={{
                    borderColor: lang === code ? 'var(--accent)' : 'var(--border)',
                    backgroundColor: lang === code ? 'var(--accent-soft)' : 'var(--bg-input)',
                    color: lang === code ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  {LANG_NAMES[code]}
                </button>
              ))}
            </div>
          </div>

          {/* Font Family */}
          <div>
            <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t(lang, 'font')}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {FONT_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => onSettingsChange({ fontFamily: f.id as FontFamilyId })}
                  className="rounded-xl border py-2 px-1 text-xs font-medium truncate"
                  style={{
                    fontFamily: f.css,
                    borderColor: settings.fontFamily === f.id ? 'var(--accent)' : 'var(--border)',
                    backgroundColor: settings.fontFamily === f.id ? 'var(--accent-soft)' : 'var(--bg-input)',
                    color: settings.fontFamily === f.id ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Font Size */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              <span>{t(lang, 'fontSize')}</span>
              <span className="font-mono-num" style={{ color: 'var(--accent)' }}>{settings.fontSize}px</span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {FONT_SIZES.map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onSettingsChange({ fontSize: sz as FontSizePx })}
                  className="rounded-xl border py-1.5 text-xs font-mono-num font-medium"
                  style={{
                    borderColor: settings.fontSize === sz ? 'var(--accent)' : 'var(--border)',
                    backgroundColor: settings.fontSize === sz ? 'var(--accent-soft)' : 'var(--bg-input)',
                    color: settings.fontSize === sz ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  {sz}
                </button>
              ))}
            </div>

            {/* Live message preview */}
            <div className="mt-2.5 rounded-2xl p-3 chat-wallpaper border" style={{ borderColor: 'var(--border)' }}>
              <div className="text-[10px] font-medium mb-1 opacity-70" style={{ color: 'var(--text-secondary)' }}>
                {t(lang, 'fontPreview')}
              </div>
              <div
                className="inline-block max-w-full rounded-2xl rounded-bl-sm px-3 py-1.5 shadow-sm"
                style={{ backgroundColor: 'var(--bg-bubble-in)', color: 'var(--text-bubble-in)' }}
              >
                <div className="chat-msg-text">{t(lang, 'fontPreviewMsg')}</div>
                <div className="text-right text-[10px] font-mono-num mt-0.5" style={{ color: 'var(--text-time-in)' }}>
                  12:34
                </div>
              </div>
            </div>
          </div>

          {/* UI Scale */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              <span>{t(lang, 'uiScale')}</span>
              <span className="font-mono-num" style={{ color: 'var(--accent)' }}>{settings.uiScale}%</span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {UI_SCALES.map((sc) => (
                <button
                  key={sc}
                  type="button"
                  onClick={() => onSettingsChange({ uiScale: sc as UiScalePct })}
                  className="rounded-xl border py-1.5 text-xs font-mono-num font-medium"
                  style={{
                    borderColor: settings.uiScale === sc ? 'var(--accent)' : 'var(--border)',
                    backgroundColor: settings.uiScale === sc ? 'var(--accent-soft)' : 'var(--bg-input)',
                    color: settings.uiScale === sc ? 'var(--accent)' : 'var(--text-primary)',
                  }}
                >
                  {sc}%
                </button>
              ))}
            </div>
          </div>

          {/* Theme Swatches */}
          <div>
            <div className="mb-1.5 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              {t(lang, 'theme')}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {THEMES.map((item) => {
                const label =
                  item.id === 'light'
                    ? lang === 'en' ? 'Light' : lang === 'es' ? 'Claro' : 'Светлая'
                    : item.id === 'dark'
                      ? lang === 'en' ? 'Dark' : lang === 'es' ? 'Oscuro' : 'Тёмная'
                      : item.name;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onThemeChange(item.id)}
                    className="flex items-center gap-2 rounded-xl border px-2.5 py-2 text-xs font-medium"
                    style={{
                      borderColor: theme === item.id ? 'var(--accent)' : 'var(--border)',
                      backgroundColor: theme === item.id ? 'var(--accent-soft)' : 'var(--bg-input)',
                    }}
                  >
                    <span
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                      style={{ backgroundColor: item.swatchBg, borderColor: 'var(--border)' }}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: item.swatchAccent }} />
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {tab === 'security' && <SecurityPanel lang={lang} />}
    </ModalShell>
  );
};

/* ===== Admin Modal ===== */
export const AdminModal: React.FC<{
  users: UserDTO[];
  me: UserDTO;
  lang: Lang;
  onClose: () => void;
  onUsersRefresh: () => void;
}> = ({ users, me, lang, onClose, onUsersRefresh }) => {
  const [tab, setTab] = useState<'users' | 'storage'>('users');
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [storage, setStorage] = useState<StorageStatsDTO | null>(null);

  const loadStorage = async () => {
    try {
      setStorage(await apiFetch<StorageStatsDTO>('/api/admin/storage'));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (tab === 'storage') void loadStorage();
  }, [tab]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername.trim(),
          displayName: newDisplay.trim() || newUsername.trim(),
          password: newPassword,
          role: newRole,
        }),
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPassword('');
      onUsersRefresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleRole = async (u: UserDTO) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: u.role === 'admin' ? 'user' : 'admin' }),
      });
      onUsersRefresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const deleteUser = async (u: UserDTO) => {
    setError('');
    try {
      await apiFetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      onUsersRefresh();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const clearCache = async () => {
    const res = await apiFetch<{ stats: StorageStatsDTO }>('/api/admin/cache/clear', { method: 'POST' });
    setStorage(res.stats);
  };

  return (
    <ModalShell title={t(lang, 'adminPanel')} onClose={onClose} wide>
      <div className="grid grid-cols-2 gap-1 rounded-xl p-1 mb-4" style={{ backgroundColor: 'var(--bg-input)' }}>
        <button
          type="button"
          onClick={() => setTab('users')}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold"
          style={{
            backgroundColor: tab === 'users' ? 'var(--bg-modal)' : 'transparent',
            color: tab === 'users' ? 'var(--text-primary)' : 'var(--text-secondary)',
          }}
        >
          <Shield className="h-3.5 w-3.5" />
          {t(lang, 'users')} ({users.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('storage')}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold"
          style={{
            backgroundColor: tab === 'storage' ? 'var(--bg-modal)' : 'transparent',
            color: tab === 'storage' ? 'var(--text-primary)' : 'var(--text-secondary)',
          }}
        >
          <HardDrive className="h-3.5 w-3.5" />
          {t(lang, 'storage')}
        </button>
      </div>

      {tab === 'users' ? (
        <div className="space-y-3.5">
          <form onSubmit={handleCreateUser} className="rounded-2xl border p-3 space-y-2" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-input)' }}>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                placeholder={t(lang, 'username')}
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                className="rounded-lg border px-3 py-1.5 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              />
              <input
                type="text"
                placeholder={t(lang, 'name')}
                value={newDisplay}
                onChange={(e) => setNewDisplay(e.target.value)}
                className="rounded-lg border px-3 py-1.5 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              />
              <input
                type="password"
                required
                placeholder={t(lang, 'password')}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="rounded-lg border px-3 py-1.5 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="rounded-lg border px-3 py-1.5 text-sm outline-none"
                style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)', color: 'var(--text-primary)' }}
              >
                <option value="user">{t(lang, 'roleUser')}</option>
                <option value="admin">{t(lang, 'roleAdmin')}</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl px-4 py-1.5 text-xs font-semibold"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
            >
              {t(lang, 'addUser')}
            </button>
          </form>

          {error && <div className="text-xs font-medium" style={{ color: 'var(--danger)' }}>{error}</div>}

          <div className="space-y-1.5">
            {users.map((u) => (
              <div key={u.id} className="flex items-center gap-3 rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border)' }}>
                <Avatar name={u.displayName} color={u.avatarColor} src={u.avatarUrl} size={34} online={u.online} />
                <div className="flex-1 min-w-0">
                  <div className="truncate text-sm font-medium">{u.displayName}</div>
                  <div className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                    @{u.username} · {u.role === 'admin' ? t(lang, 'roleAdmin') : t(lang, 'roleUser')}
                  </div>
                </div>
                {u.id !== me.id && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void toggleRole(u)}
                      className="rounded-lg border px-2 py-1 text-xs font-medium"
                      style={{ borderColor: 'var(--border)', color: 'var(--accent)' }}
                    >
                      {u.role === 'admin' ? t(lang, 'makeUser') : t(lang, 'makeAdmin')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteUser(u)}
                      className="flex h-7 w-7 items-center justify-center rounded-lg"
                      style={{ color: 'var(--danger)' }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {!storage ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--accent)' }} />
            </div>
          ) : (
            <>
              <div className="rounded-xl p-3 text-xs font-mono-num" style={{ backgroundColor: 'var(--bg-input)', color: 'var(--text-secondary)' }}>
                {storage.dataDir} · <strong style={{ color: 'var(--text-primary)' }}>{formatBytes(storage.totalBytes)}</strong>
              </div>
              <div className="space-y-1.5 text-sm">
                {[
                  { path: 'db/chat.sqlite', label: t(lang, 'dbLabel'), bytes: storage.dbSizeBytes, count: null },
                  { path: 'uploads/images/', label: t(lang, 'images'), ...storage.uploads.images },
                  { path: 'uploads/voice/', label: t(lang, 'voice'), ...storage.uploads.voice },
                  { path: 'uploads/video/', label: t(lang, 'video'), ...storage.uploads.video },
                  { path: 'uploads/files/', label: t(lang, 'files'), ...storage.uploads.files },
                  { path: 'uploads/avatars/', label: t(lang, 'avatars'), ...storage.uploads.avatars },
                  { path: 'cache/thumbnails/', label: t(lang, 'cacheThumbs'), ...storage.cache.thumbnails },
                  { path: 'cache/temp/', label: t(lang, 'cacheTemp'), ...storage.cache.temp },
                ].map((row) => (
                  <div key={row.path} className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex items-center gap-2 min-w-0">
                      <Folder className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-xs">{row.label}</div>
                        <div className="truncate text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>{row.path}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0 font-mono-num text-xs">
                      <span className="font-medium">{formatBytes(row.bytes)}</span>
                      {row.count !== null && <span className="ml-1.5 text-[10px]" style={{ color: 'var(--text-muted)' }}>({row.count})</span>}
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void clearCache()}
                className="w-full rounded-xl py-2 text-xs font-semibold border"
                style={{ borderColor: 'var(--border)', color: 'var(--accent)' }}
              >
                {t(lang, 'clearCache')}
              </button>
            </>
          )}
        </div>
      )}
    </ModalShell>
  );
};
