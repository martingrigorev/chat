import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit3,
  FileText,
  Info,
  Loader2,
  Menu,
  MessageSquarePlus,
  Mic,
  MoreVertical,
  Paperclip,
  RefreshCw,
  Reply,
  Search,
  Send,
  Settings,
  Shield,
  Smile,
  Trash2,
  Users,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import {
  EDIT_WINDOW_MS,
  QUICK_REACTIONS,
  type ChatDTO,
  type MessageDTO,
  type ThemeId,
  type UserDTO,
} from '../shared/types';
import { apiFetch, getWsUrl, resolveApiUrl, setAuthToken } from './lib/api';
import {
  cacheChats,
  cacheMessages,
  clearCachedChat,
  getCachedChats,
  getCachedMessages,
} from './lib/cache';
import {
  formatBytes,
  formatChatListTime,
  formatDateDivider,
  formatLastSeen,
  formatTime,
} from './lib/format';
import { LANG_LABELS, t, type Lang } from './lib/i18n';
import {
  playNotificationSound,
  playSendSound,
  sendSystemNotification,
  unlockNotificationAudio,
  updateUnreadBadge,
} from './lib/notifications';
import {
  attachQueueCallbacks,
  cancelQueuedMessage,
  enqueueMessage,
  flushSendQueue,
  loadPersistedOutbox,
  makeOptimisticMessage,
  retryQueuedMessage,
  type OutboxItem,
} from './lib/sendQueue';
import { extractVideoFirstFrame, prepareImageForUpload } from './lib/imagePrep';
import { loadSettings, saveAndApplySettings, type AppSettings } from './lib/settings';
import { applyTheme, getSavedTheme } from './lib/themes';
import { AuthScreen } from './components/AuthScreen';
import { Avatar, ChatLogo } from './components/ChatLogo';
import { EmojiPicker } from './components/EmojiPicker';
import { checkKolobangaOnly, formatKolobangaPreview, MessageText } from './components/Kolobanga';
import { VideoMessagePlayer, VideoNotePlayer, VoicePlayer } from './components/MediaMessages';
import { MediaRecorderBar, type MediaRecorderControl } from './components/MediaRecorderBar';
import { AdminModal, ChatInfoModal, NewGroupModal, ProfileModal } from './components/Modals';
import { ThemeSelector } from './components/ThemeSelector';
import { PWAInstallButton } from './components/PWAInstallButton';

type SidebarTab = 'all' | 'direct' | 'group' | 'people';

interface ToastNotification {
  id: string;
  title: string;
  body: string;
  chatId?: string;
  variant?: 'info' | 'error';
}

interface LightboxItem {
  fullUrl: string;
  thumbUrl?: string;
  name?: string;
}

interface LightboxState {
  items: LightboxItem[];
  index: number;
}

function getPreviewText(msg: MessageDTO | null, showSender: boolean, lang: Lang): string {
  if (!msg) return t(lang, 'noMessages');
  let content = formatKolobangaPreview(msg.text);
  if (msg.type === 'image') content = msg.text ? `${t(lang, 'photo')}: ${content}` : t(lang, 'photo');
  else if (msg.type === 'voice') content = t(lang, 'voiceMsg');
  else if (msg.type === 'video_note') content = t(lang, 'videoMsg');
  else if (msg.type === 'file') content = msg.file?.originalName || t(lang, 'file');
  if (showSender && msg.type !== 'system' && msg.senderName) {
    return `${msg.senderName.split(' ')[0]}: ${content}`;
  }
  return content;
}

export default function App() {
  const [theme, setTheme] = useState<ThemeId>(() => getSavedTheme());
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const lang = settings.language;

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAndApplySettings(next);
      return next;
    });
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    saveAndApplySettings(settings);
  }, [settings]);

  const [booting, setBooting] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [me, setMe] = useState<UserDTO | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const [users, setUsers] = useState<UserDTO[]>([]);
  const [chats, setChats] = useState<ChatDTO[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, MessageDTO[]>>({});
  const [hasMoreByChat, setHasMoreByChat] = useState<Record<string, boolean>>({});
  const [loadingMsgs, setLoadingMsgs] = useState(false);

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('all');
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState('');
  const [chatSearchResults, setChatSearchResults] = useState<MessageDTO[] | null>(null);

  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageDTO | null>(null);
  const [editingMsg, setEditingMsg] = useState<MessageDTO | null>(null);
  const [recordMode, setRecordMode] = useState<'voice' | 'video_note' | null>(null);
  const [recordLocked, setRecordLocked] = useState(true);
  const [slideCancelOffset, setSlideCancelOffset] = useState(0);
  const [slideLockOffset, setSlideLockOffset] = useState(0);
  const [preferredRecButton, setPreferredRecButton] = useState<'voice' | 'video_note'>(() => {
    try {
      return localStorage.getItem('chat_rec_mode') === 'video_note' ? 'video_note' : 'voice';
    } catch {
      return 'voice';
    }
  });
  const [recModeBump, setRecModeBump] = useState(0);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [queueCount, setQueueCount] = useState(0);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [wsConnected, setWsConnected] = useState(false);

  const [typingByChat, setTypingByChat] = useState<Record<string, Record<string, { name: string; kind: string; ts: number }>>>({});

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [fabMenuOpen, setFabMenuOpen] = useState(false);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [showChatInfo, setShowChatInfo] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [confirmClearChatId, setConfirmClearChatId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);

  const [contextMenu, setContextMenu] = useState<{ msg: MessageDTO; x: number; y: number } | null>(null);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const meRef = useRef<UserDTO | null>(null);
  const chatsRef = useRef<ChatDTO[]>([]);
  const langRef = useRef<Lang>(lang);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const typingThrottleRef = useRef<number>(0);
  const recorderControlRef = useRef<MediaRecorderControl | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recordLockedRef = useRef(true);
  recordLockedRef.current = recordLocked;
  const gestureRef = useRef<{
    active: boolean;
    startedRec: boolean;
    startX: number;
    startY: number;
    pointerId: number;
    cleanup?: () => void;
  }>({ active: false, startedRec: false, startX: 0, startY: 0, pointerId: -1 });

  activeChatIdRef.current = activeChatId;
  meRef.current = me;
  chatsRef.current = chats;
  langRef.current = lang;

  const pushToast = useCallback((toast: Omit<ToastNotification, 'id'>) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 3600);
  }, []);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void flushSendQueue();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const onFirstGesture = () => {
      unlockNotificationAudio();
    };
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    window.addEventListener('touchstart', onFirstGesture, { passive: true });
    window.addEventListener('keydown', onFirstGesture, { passive: true });
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('touchstart', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, []);

  useEffect(() => {
    const totalUnread = chats.reduce((acc, c) => acc + (c.muted ? 0 : c.unreadCount), 0);
    updateUnreadBadge(totalUnread);
  }, [chats]);

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setTypingByChat((prev) => {
        let changed = false;
        const next: typeof prev = {};
        for (const [cid, usersMap] of Object.entries(prev)) {
          const kept: typeof usersMap = {};
          for (const [uid, info] of Object.entries(usersMap)) {
            if (now - info.ts < 4500) kept[uid] = info;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[cid] = kept;
        }
        return changed ? next : prev;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setEmojiOpen(false);
        setChatMenuOpen(false);
        setFabMenuOpen(false);
        setLightbox(null);
      } else if (e.key === 'ArrowLeft') {
        setLightbox((prev) =>
          prev && prev.items.length > 1
            ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length }
            : prev
        );
      } else if (e.key === 'ArrowRight') {
        setLightbox((prev) =>
          prev && prev.items.length > 1
            ? { ...prev, index: (prev.index + 1) % prev.items.length }
            : prev
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const st = await apiFetch<{ needsAdminSetup: boolean }>('/api/auth/status');
      setNeedsAdminSetup(st.needsAdminSetup);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let active = true;
    const boot = async () => {
      await refreshAuthStatus();
      try {
        const res = await apiFetch<{ user: UserDTO; token: string }>('/api/auth/me');
        if (!active) return;
        setAuthToken(res.token);
        setToken(res.token);
        setMe(res.user);
      } catch {
        if (!active) return;
        setMe(null);
      } finally {
        if (active) setBooting(false);
      }
    };
    void boot();
    return () => {
      active = false;
    };
  }, [refreshAuthStatus]);

  const loadUsers = useCallback(async () => {
    try {
      const res = await apiFetch<{ users: UserDTO[] }>('/api/users');
      setUsers(res.users);
    } catch {
      // ignore
    }
  }, []);

  const loadChats = useCallback(async () => {
    const currentUser = meRef.current;
    if (!currentUser) return;
    try {
      const res = await apiFetch<{ chats: ChatDTO[] }>('/api/chats');
      setChats(res.chats);
      void cacheChats(currentUser.id, res.chats);
    } catch {
      // ignore
    }
  }, []);

  const markChatRead = useCallback(async (chatId: string, messageId: number) => {
    if (!messageId || messageId <= 0) return;
    setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, unreadCount: 0 } : c)));
    try {
      await apiFetch(`/api/chats/${chatId}/read`, {
        method: 'POST',
        body: JSON.stringify({ messageId }),
      });
    } catch {
      // ignore
    }
  }, []);

  const openChatMessages = useCallback(
    async (chatId: string) => {
      setLoadingMsgs(true);
      const cached = await getCachedMessages(chatId);
      if (cached && cached.length > 0) {
        setMessagesByChat((prev) => ({
          ...prev,
          [chatId]: prev[chatId]?.length ? prev[chatId] : cached,
        }));
      }
      try {
        const res = await apiFetch<{ messages: MessageDTO[]; hasMore: boolean }>(
          `/api/chats/${chatId}/messages?limit=50`
        );
        setHasMoreByChat((prev) => ({ ...prev, [chatId]: res.hasMore }));
        setMessagesByChat((prev) => {
          const existingPending = (prev[chatId] || []).filter((m) => m.id < 0);
          const serverClientIds = new Set(res.messages.map((m) => m.clientId));
          const merged = [
            ...res.messages.map((m) => ({
              ...m,
              status: m.readByAll ? ('read' as const) : ('sent' as const),
            })),
            ...existingPending.filter((p) => !serverClientIds.has(p.clientId)),
          ];
          void cacheMessages(chatId, res.messages);
          return { ...prev, [chatId]: merged };
        });
        const lastServerMsg = res.messages[res.messages.length - 1];
        if (lastServerMsg && activeChatIdRef.current === chatId) {
          void markChatRead(chatId, lastServerMsg.id);
        }
      } catch {
        // stay on cached data
      } finally {
        setLoadingMsgs(false);
      }
    },
    [markChatRead]
  );

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    const initData = async () => {
      const cached = await getCachedChats(me.id);
      if (!cancelled && cached && cached.length > 0) setChats(cached);
      await Promise.all([loadChats(), loadUsers()]);
      const pending = await loadPersistedOutbox();
      if (!cancelled && pending.length > 0) {
        setMessagesByChat((prev) => {
          const next = { ...prev };
          for (const item of pending) {
            const list = next[item.chatId] || [];
            if (!list.some((m) => m.clientId === item.clientId)) {
              next[item.chatId] = [...list, makeOptimisticMessage(item, me)];
            }
          }
          return next;
        });
        void flushSendQueue();
      }
    };
    void initData();
    return () => {
      cancelled = true;
    };
  }, [me, loadChats, loadUsers]);

  useEffect(() => {
    if (!me) {
      attachQueueCallbacks(null);
      return;
    }
    attachQueueCallbacks({
      onQueueCountChange: setQueueCount,
      onStatusChange: (clientId, chatId, patch) => {
        setMessagesByChat((prev) => {
          const list = prev[chatId];
          if (!list) return prev;
          return {
            ...prev,
            [chatId]: list.map((m) => (m.clientId === clientId ? { ...m, ...patch } : m)),
          };
        });
      },
      onConfirmed: (clientId, chatId, serverMessage) => {
        setMessagesByChat((prev) => {
          const list = prev[chatId] || [];
          const hasReal = list.some((m) => m.id === serverMessage.id);
          let nextList: MessageDTO[];
          if (hasReal) {
            nextList = list.filter((m) => m.clientId !== clientId || m.id === serverMessage.id);
          } else {
            nextList = list.map((m) => (m.clientId === clientId ? serverMessage : m));
            if (!nextList.some((m) => m.id === serverMessage.id)) nextList = [...nextList, serverMessage];
          }
          void cacheMessages(chatId, nextList);
          return { ...prev, [chatId]: nextList };
        });
        setChats((prev) => {
          const idx = prev.findIndex((c) => c.id === chatId);
          if (idx === -1) {
            void loadChats();
            return prev;
          }
          const updated: ChatDTO = {
            ...prev[idx],
            lastMessage: serverMessage,
            updatedAt: serverMessage.createdAt,
          };
          const next = [updated, ...prev.filter((c) => c.id !== chatId)];
          if (meRef.current) void cacheChats(meRef.current.id, next);
          return next;
        });
      },
    });
    return () => attachQueueCallbacks(null);
  }, [me, loadChats]);

  useEffect(() => {
    if (!me) return;
    let closedByEffect = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (closedByEffect) return;
      const ws = new WebSocket(getWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setWsConnected(true);
        if (token) ws.send(JSON.stringify({ type: 'auth', token }));
        void flushSendQueue();
        void loadChats();
        void loadUsers();
      };

      ws.onmessage = (ev) => {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        const evtType = String(data.type || '');

        if (evtType === 'presence:update') {
          const uid = String(data.userId);
          const online = Boolean(data.online);
          const lastSeenAt = Number(data.lastSeenAt || Date.now());
          setUsers((prev) => prev.map((u) => (u.id === uid ? { ...u, online, lastSeenAt } : u)));
          setChats((prev) =>
            prev.map((c) => ({
              ...c,
              peerUser: c.peerUser && c.peerUser.id === uid ? { ...c.peerUser, online, lastSeenAt } : c.peerUser,
              members: c.members.map((m) => (m.userId === uid ? { ...m, online, lastSeenAt } : m)),
            }))
          );
        } else if (evtType === 'user:created') {
          const u = data.user as UserDTO;
          setUsers((prev) => (prev.some((x) => x.id === u.id) ? prev : [...prev, u]));
        } else if (evtType === 'user:updated') {
          const u = data.user as UserDTO;
          setUsers((prev) => prev.map((x) => (x.id === u.id ? u : x)));
          if (meRef.current && u.id === meRef.current.id) setMe(u);
          void loadChats();
        } else if (evtType === 'user:deleted') {
          const uid = String(data.userId);
          setUsers((prev) => prev.filter((x) => x.id !== uid));
        } else if (evtType === 'chat:created') {
          const chat = data.chat as ChatDTO;
          setChats((prev) => {
            if (prev.some((c) => c.id === chat.id)) return prev;
            const next = [chat, ...prev];
            if (meRef.current) void cacheChats(meRef.current.id, next);
            return next;
          });
        } else if (evtType === 'chat:updated') {
          const chat = data.chat as ChatDTO;
          setChats((prev) => {
            const exists = prev.some((c) => c.id === chat.id);
            const next = exists ? prev.map((c) => (c.id === chat.id ? chat : c)) : [chat, ...prev];
            next.sort((a, b) => b.updatedAt - a.updatedAt);
            if (meRef.current) void cacheChats(meRef.current.id, next);
            return next;
          });
        } else if (evtType === 'chat:deleted') {
          const cid = String(data.chatId);
          setChats((prev) => prev.filter((c) => c.id !== cid));
          setMessagesByChat((prev) => {
            const next = { ...prev };
            delete next[cid];
            return next;
          });
          if (activeChatIdRef.current === cid) setActiveChatId(null);
          void clearCachedChat(cid);
        } else if (evtType === 'chat:cleared') {
          const cid = String(data.chatId);
          setMessagesByChat((prev) => ({ ...prev, [cid]: [] }));
          setChats((prev) => prev.map((c) => (c.id === cid ? { ...c, lastMessage: null, unreadCount: 0 } : c)));
          void clearCachedChat(cid);
        } else if (evtType === 'message:new') {
          const msg = data.message as MessageDTO;
          const isMine = msg.senderId === meRef.current?.id;
          const isActive = activeChatIdRef.current === msg.chatId;

          setMessagesByChat((prev) => {
            const list = prev[msg.chatId] || [];
            if (list.some((m) => m.id === msg.id)) return prev;
            const byClientIdx = list.findIndex((m) => m.clientId === msg.clientId);
            const nextList =
              byClientIdx !== -1
                ? list.map((m, i) => (i === byClientIdx ? { ...msg, status: msg.readByAll ? ('read' as const) : ('sent' as const) } : m))
                : [...list, { ...msg, status: msg.readByAll ? ('read' as const) : ('sent' as const) }];
            void cacheMessages(msg.chatId, nextList);
            return { ...prev, [msg.chatId]: nextList };
          });

          setTypingByChat((prev) => {
            const cm = prev[msg.chatId];
            if (!cm || !cm[msg.senderId]) return prev;
            const nextCm = { ...cm };
            delete nextCm[msg.senderId];
            return { ...prev, [msg.chatId]: nextCm };
          });

          const existingChat = chatsRef.current.find((c) => c.id === msg.chatId);
          setChats((prev) => {
            const idx = prev.findIndex((c) => c.id === msg.chatId);
            if (idx === -1) {
              void loadChats();
              return prev;
            }
            const existing = prev[idx];
            const unread = !isMine && !isActive && msg.type !== 'system' ? existing.unreadCount + 1 : existing.unreadCount;
            const updated: ChatDTO = {
              ...existing,
              lastMessage: msg,
              updatedAt: msg.createdAt,
              unreadCount: isActive ? 0 : unread,
            };
            const next = [updated, ...prev.filter((c) => c.id !== msg.chatId)];
            if (meRef.current) void cacheChats(meRef.current.id, next);
            return next;
          });

          if (!isMine && msg.type !== 'system' && !existingChat?.muted) {
            const isGroup = existingChat?.type === 'group';
            const title = existingChat
              ? isGroup
                ? existingChat.title
                : msg.senderName
              : msg.senderName;
            const body = getPreviewText(msg, isGroup, langRef.current);
            // Play short water-bloop sound across ALL unmuted chats (including the active open chat)
            playNotificationSound();
            if (!isActive || document.hidden) {
              sendSystemNotification(title, body, msg.chatId, (targetId) => {
                setActiveChatId(targetId);
                void openChatMessages(targetId);
              });
            }
            if (!isActive) pushToast({ title, body, chatId: msg.chatId, variant: 'info' });
          }

          if (isActive && !isMine && !document.hidden) void markChatRead(msg.chatId, msg.id);
        } else if (evtType === 'message:updated') {
          const msg = data.message as MessageDTO;
          setMessagesByChat((prev) => {
            const list = prev[msg.chatId];
            if (!list) return prev;
            const nextList = list.map((m) =>
              m.id === msg.id ? { ...msg, status: msg.readByAll ? ('read' as const) : ('sent' as const) } : m
            );
            void cacheMessages(msg.chatId, nextList);
            return { ...prev, [msg.chatId]: nextList };
          });
          setChats((prev) =>
            prev.map((c) => (c.id === msg.chatId && c.lastMessage?.id === msg.id ? { ...c, lastMessage: msg } : c))
          );
        } else if (evtType === 'message:deleted') {
          const cid = String(data.chatId);
          const mid = Number(data.messageId);
          setMessagesByChat((prev) => {
            const list = prev[cid];
            if (!list) return prev;
            const nextList = list.filter((m) => m.id !== mid);
            void cacheMessages(cid, nextList);
            return { ...prev, [cid]: nextList };
          });
          void loadChats();
        } else if (evtType === 'message:reaction') {
          const cid = String(data.chatId);
          const mid = Number(data.messageId);
          const reactions = data.reactions as MessageDTO['reactions'];
          setMessagesByChat((prev) => {
            const list = prev[cid];
            if (!list) return prev;
            return { ...prev, [cid]: list.map((m) => (m.id === mid ? { ...m, reactions } : m)) };
          });
        } else if (evtType === 'chat:read') {
          const cid = String(data.chatId);
          const readerId = String(data.userId);
          const readMsgId = Number(data.messageId);
          if (readerId !== meRef.current?.id) {
            setMessagesByChat((prev) => {
              const list = prev[cid];
              if (!list) return prev;
              return {
                ...prev,
                [cid]: list.map((m) =>
                  m.senderId === meRef.current?.id && m.id > 0 && m.id <= readMsgId
                    ? { ...m, readByAll: true, status: 'read' }
                    : m
                ),
              };
            });
          }
        } else if (evtType === 'typing') {
          const cid = String(data.chatId);
          const uid = String(data.userId);
          const isTyping = Boolean(data.isTyping);
          const kind = String(data.kind || 'text');
          const chat = chatsRef.current.find((c) => c.id === cid);
          const name = chat?.members.find((m) => m.userId === uid)?.displayName || '';
          setTypingByChat((prev) => {
            const cm = { ...(prev[cid] || {}) };
            if (isTyping) cm[uid] = { name, kind, ts: Date.now() };
            else delete cm[uid];
            return { ...prev, [cid]: cm };
          });
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByEffect) {
          reconnectTimer = setTimeout(connect, Math.min(10000, 1000 * Math.pow(1.6, attempt++)));
        }
      };
      ws.onerror = () => ws.close();
    };

    connect();
    return () => {
      closedByEffect = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [me, token, loadChats, loadUsers, markChatRead, openChatMessages, pushToast]);

  const selectChat = useCallback(
    (chatId: string) => {
      setActiveChatId(chatId);
      setReplyTo(null);
      setEditingMsg(null);
      setChatSearchOpen(false);
      setChatSearchQuery('');
      setChatSearchResults(null);
      setChatMenuOpen(false);
      setEmojiOpen(false);
      setRecordMode(null);
      void openChatMessages(chatId);
    },
    [openChatMessages]
  );

  const activeMessages = activeChatId ? messagesByChat[activeChatId] || [] : [];
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [activeChatId, activeMessages.length]);

  const activeChat = useMemo(() => chats.find((c) => c.id === activeChatId) || null, [chats, activeChatId]);

  const loadOlderMessages = async () => {
    if (!activeChatId) return;
    const firstReal = activeMessages.find((m) => m.id > 0);
    if (!firstReal) return;
    try {
      const res = await apiFetch<{ messages: MessageDTO[]; hasMore: boolean }>(
        `/api/chats/${activeChatId}/messages?before=${firstReal.id}&limit=50`
      );
      setHasMoreByChat((prev) => ({ ...prev, [activeChatId]: res.hasMore }));
      setMessagesByChat((prev) => {
        const current = prev[activeChatId] || [];
        const ids = new Set(current.map((m) => m.id));
        const older = res.messages
          .filter((m) => !ids.has(m.id))
          .map((m) => ({ ...m, status: m.readByAll ? ('read' as const) : ('sent' as const) }));
        return { ...prev, [activeChatId]: [...older, ...current] };
      });
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!chatSearchOpen || !activeChatId || !chatSearchQuery.trim()) {
      setChatSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch<{ messages: MessageDTO[] }>(
          `/api/chats/${activeChatId}/messages?q=${encodeURIComponent(chatSearchQuery.trim())}&limit=30`
        );
        setChatSearchResults(res.messages);
      } catch {
        setChatSearchResults([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [chatSearchOpen, activeChatId, chatSearchQuery]);

  const emitTyping = useCallback((chatId: string, kind: 'text' | 'voice' | 'video_note' = 'text') => {
    const now = Date.now();
    if (now - typingThrottleRef.current < 1800) return;
    typingThrottleRef.current = now;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'typing', chatId, isTyping: true, kind }));
    }
  }, []);

  const handleSendText = async () => {
    if (!activeChatId || !me) return;
    const text = draft.trim();
    if (!text) return;

    if (editingMsg) {
      const target = editingMsg;
      setEditingMsg(null);
      setDraft('');
      try {
        const res = await apiFetch<{ message: MessageDTO }>(`/api/messages/${target.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ text }),
        });
        setMessagesByChat((prev) => ({
          ...prev,
          [activeChatId]: (prev[activeChatId] || []).map((m) =>
            m.id === target.id ? { ...res.message, status: res.message.readByAll ? 'read' : 'sent' } : m
          ),
        }));
      } catch (err) {
        pushToast({ title: 'Error', body: (err as Error).message, variant: 'error' });
      }
      return;
    }

    const clientId = crypto.randomUUID();
    const item: OutboxItem = {
      clientId,
      chatId: activeChatId,
      type: 'text',
      text,
      replyToId: replyTo?.id && replyTo.id > 0 ? replyTo.id : null,
      createdAt: Date.now(),
      attempts: 0,
    };
    const replyPreview =
      replyTo && replyTo.id > 0
        ? { id: replyTo.id, senderId: replyTo.senderId, senderName: replyTo.senderName, type: replyTo.type, text: replyTo.text }
        : null;

    setDraft('');
    setReplyTo(null);
    setEmojiOpen(false);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';

    const optimistic = makeOptimisticMessage(item, me, replyPreview);
    setMessagesByChat((prev) => ({ ...prev, [activeChatId]: [...(prev[activeChatId] || []), optimistic] }));
    setChats((prev) => {
      const idx = prev.findIndex((c) => c.id === activeChatId);
      if (idx === -1) return prev;
      return [{ ...prev[idx], lastMessage: optimistic, updatedAt: optimistic.createdAt }, ...prev.filter((c) => c.id !== activeChatId)];
    });
    playSendSound();
    await enqueueMessage(item);
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !activeChatId || !me) return;

    const captionText = draft.trim();
    const replyTargetId = replyTo?.id && replyTo.id > 0 ? replyTo.id : null;
    setDraft('');
    setReplyTo(null);

    const baseTime = Date.now();
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      const isImg = file.type.startsWith('image/');
      const isVideo =
        file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name);
      const clientId = crypto.randomUUID();

      let item: OutboxItem;
      if (isImg) {
        const prepared = await prepareImageForUpload(file);
        item = {
          clientId,
          chatId: activeChatId,
          type: 'image',
          text: i === 0 ? captionText : '',
          replyToId: i === 0 ? replyTargetId : null,
          fileBlob: prepared.optimizedBlob,
          thumbBlob: prepared.thumbnailBlob,
          previewDataUrl: prepared.previewDataUrl,
          fileName: prepared.fileName,
          fileCategory: 'images',
          fileMimeType: prepared.mimeType,
          width: prepared.width,
          height: prepared.height,
          createdAt: baseTime + i,
          attempts: 0,
        };
      } else if (isVideo) {
        const preview = await extractVideoFirstFrame(file, 480);
        item = {
          clientId,
          chatId: activeChatId,
          type: 'file',
          text: i === 0 ? captionText : '',
          replyToId: i === 0 ? replyTargetId : null,
          fileBlob: file,
          thumbBlob: preview.thumbnailBlob,
          previewDataUrl: preview.previewDataUrl,
          fileName: file.name,
          fileCategory: 'video',
          fileMimeType: file.type || 'video/mp4',
          durationSec: preview.durationSec,
          width: preview.width,
          height: preview.height,
          createdAt: baseTime + i,
          attempts: 0,
        };
      } else {
        item = {
          clientId,
          chatId: activeChatId,
          type: 'file',
          text: i === 0 ? captionText : '',
          replyToId: i === 0 ? replyTargetId : null,
          fileBlob: file,
          fileName: file.name,
          fileCategory: 'files',
          fileMimeType: file.type || 'application/octet-stream',
          createdAt: baseTime + i,
          attempts: 0,
        };
      }

      setMessagesByChat((prev) => ({
        ...prev,
        [activeChatId]: [...(prev[activeChatId] || []), makeOptimisticMessage(item, me)],
      }));
      if (i === 0) playSendSound();
      await enqueueMessage(item);
    }
  };

  const handleRecordedMedia = async (
    blob: Blob,
    durationSec: number,
    mimeType: string,
    thumbBlob?: Blob,
    previewDataUrl?: string
  ) => {
    const mode = recordMode;
    setRecordMode(null);
    setRecordLocked(true);
    setSlideCancelOffset(0);
    setSlideLockOffset(0);
    if (!mode || !activeChatId || !me) return;
    const ext = mimeType.includes('ogg')
      ? '.ogg'
      : mimeType.includes('3gp')
        ? '.3gp'
        : mimeType.includes('aac')
          ? '.aac'
          : mimeType.includes('mp4')
            ? mode === 'voice'
              ? '.m4a'
              : '.mp4'
            : '.webm';
    const item: OutboxItem = {
      clientId: crypto.randomUUID(),
      chatId: activeChatId,
      type: mode,
      text: '',
      replyToId: replyTo?.id && replyTo.id > 0 ? replyTo.id : null,
      fileBlob: blob,
      thumbBlob,
      previewDataUrl,
      fileName: `${mode}_${Date.now()}${ext}`,
      fileCategory: mode === 'voice' ? 'voice' : 'video',
      fileMimeType: mimeType,
      durationSec,
      createdAt: Date.now(),
      attempts: 0,
    };
    setReplyTo(null);
    setMessagesByChat((prev) => ({ ...prev, [activeChatId]: [...(prev[activeChatId] || []), makeOptimisticMessage(item, me)] }));
    playSendSound();
    await enqueueMessage(item);
  };

  const toggleRecButtonMode = useCallback(() => {
    setPreferredRecButton((prev) => {
      const next = prev === 'voice' ? 'video_note' : 'voice';
      try {
        localStorage.setItem('chat_rec_mode', next);
      } catch {
        // ignore
      }
      return next;
    });
    setRecModeBump((n) => n + 1);
  }, []);

  const handleRecButtonPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!activeChat || recordMode) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    gestureRef.current.cleanup?.();
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    const startX = e.clientX;
    const startY = e.clientY;
    const pointerId = e.pointerId;
    const modeToStart = preferredRecButton;
    const chatIdForTyping = activeChat.id;

    const cleanup = () => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      gestureRef.current.active = false;
      gestureRef.current.cleanup = undefined;
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId || !gestureRef.current.active) return;
      if (!gestureRef.current.startedRec || recordLockedRef.current) return;
      const dx = Math.max(0, startX - ev.clientX);
      const dy = Math.max(0, startY - ev.clientY);
      setSlideCancelOffset(dx);
      setSlideLockOffset(dy);

      if (dx > 85) {
        cleanup();
        setSlideCancelOffset(0);
        setSlideLockOffset(0);
        setRecordLocked(true);
        recorderControlRef.current?.cancel();
      } else if (dy > 65) {
        cleanup();
        setSlideCancelOffset(0);
        setSlideLockOffset(0);
        setRecordLocked(true);
      }
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId || !gestureRef.current.active) return;
      const wasRecording = gestureRef.current.startedRec;
      cleanup();
      setSlideCancelOffset(0);
      setSlideLockOffset(0);

      if (!wasRecording) {
        toggleRecButtonMode();
      } else if (!recordLockedRef.current) {
        recorderControlRef.current?.stopAndSend();
      }
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId || !gestureRef.current.active) return;
      const wasRecording = gestureRef.current.startedRec;
      cleanup();
      setSlideCancelOffset(0);
      setSlideLockOffset(0);
      setRecordLocked(true);
      if (wasRecording) {
        recorderControlRef.current?.cancel();
      }
    };

    gestureRef.current = {
      active: true,
      startedRec: false,
      startX,
      startY,
      pointerId,
      cleanup,
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);

    holdTimerRef.current = setTimeout(() => {
      if (!gestureRef.current.active) return;
      gestureRef.current.startedRec = true;
      setSlideCancelOffset(0);
      setSlideLockOffset(0);
      setRecordLocked(false);
      emitTyping(chatIdForTyping, modeToStart);
      setRecordMode(modeToStart);
    }, 220);
  };

  const handleToggleReaction = async (msgId: number, emoji: string) => {
    setContextMenu(null);
    if (msgId <= 0) return;
    try {
      await apiFetch(`/api/messages/${msgId}/reactions`, { method: 'POST', body: JSON.stringify({ emoji }) });
    } catch {
      // ignore
    }
  };

  const handleDeleteMessage = async (msg: MessageDTO) => {
    setContextMenu(null);
    if (msg.id < 0) {
      await cancelQueuedMessage(msg.clientId);
      setMessagesByChat((prev) => ({
        ...prev,
        [msg.chatId]: (prev[msg.chatId] || []).filter((m) => m.clientId !== msg.clientId),
      }));
      return;
    }
    try {
      await apiFetch(`/api/messages/${msg.id}`, { method: 'DELETE' });
    } catch {
      // ignore
    }
  };

  const handleStartEdit = (msg: MessageDTO) => {
    setContextMenu(null);
    setReplyTo(null);
    setEditingMsg(msg);
    setDraft(msg.text);
    setTimeout(() => textareaRef.current?.focus(), 50);
  };

  const handleOpenDirectWith = async (peerId: string) => {
    try {
      const res = await apiFetch<{ chat: ChatDTO }>('/api/chats/direct', {
        method: 'POST',
        body: JSON.stringify({ peerId }),
      });
      setChats((prev) => (prev.some((c) => c.id === res.chat.id) ? prev : [res.chat, ...prev]));
      setSidebarTab('all');
      selectChat(res.chat.id);
    } catch (err) {
      pushToast({ title: 'Error', body: (err as Error).message, variant: 'error' });
    }
  };

  const handleClearChatConfirmed = async (chatId: string) => {
    setConfirmClearChatId(null);
    setShowChatInfo(false);
    try {
      await apiFetch(`/api/chats/${chatId}/messages`, { method: 'DELETE' });
    } catch (err) {
      pushToast({ title: 'Error', body: (err as Error).message, variant: 'error' });
    }
  };

  const handleDeleteChat = async (chatId: string) => {
    setShowChatInfo(false);
    try {
      await apiFetch(`/api/chats/${chatId}`, { method: 'DELETE' });
    } catch (err) {
      pushToast({ title: 'Error', body: (err as Error).message, variant: 'error' });
    }
  };

  const handleToggleMute = async (chat: ChatDTO) => {
    setChatMenuOpen(false);
    try {
      const res = await apiFetch<{ chat: ChatDTO }>(`/api/chats/${chat.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ muted: !chat.muted }),
      });
      setChats((prev) => prev.map((c) => (c.id === chat.id ? res.chat : c)));
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setToken(null);
    setMe(null);
    setChats([]);
    setUsers([]);
    setActiveChatId(null);
    setMessagesByChat({});
    setShowProfile(false);
    setDrawerOpen(false);
    void refreshAuthStatus();
  };

  const filteredChats = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    return chats.filter((c) => {
      if (sidebarTab === 'direct' && c.type !== 'direct') return false;
      if (sidebarTab === 'group' && c.type !== 'group') return false;
      if (q) {
        if (
          !c.title.toLowerCase().includes(q) &&
          !c.peerUser?.username.toLowerCase().includes(q) &&
          !c.lastMessage?.text.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [chats, sidebarTab, sidebarSearch]);

  const filteredUsers = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    return users.filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q));
  }, [users, sidebarSearch]);

  const activeTypingText = useMemo(() => {
    if (!activeChatId) return null;
    const map = typingByChat[activeChatId];
    if (!map) return null;
    const entries = Object.values(map);
    if (entries.length === 0) return null;
    const first = entries[0];
    if (first.kind === 'voice') return t(lang, 'recVoice');
    if (first.kind === 'video_note') return t(lang, 'recVideo');
    return activeChat?.type === 'group' && first.name ? `${first.name} ${t(lang, 'typing')}` : t(lang, 'typing');
  }, [activeChatId, typingByChat, activeChat, lang]);

  const canEditMessage = (msg: MessageDTO) =>
    me && msg.senderId === me.id && msg.id > 0 && msg.type === 'text' && Date.now() - msg.createdAt < EDIT_WINDOW_MS;

  const canDeleteMessage = (msg: MessageDTO) =>
    Boolean(me && (msg.senderId === me.id || me.role === 'admin' || activeChat?.members.some((m) => m.userId === me.id && m.role === 'owner')));

  if (booting) {
    return (
      <div className="flex h-full w-full items-center justify-center chat-wallpaper">
        <ChatLogo size={56} />
      </div>
    );
  }

  if (!me) {
    return (
      <AuthScreen
        needsAdminSetup={needsAdminSetup}
        theme={theme}
        onThemeChange={setTheme}
        lang={lang}
        onLangChange={(l) => updateSettings({ language: l })}
        onAuthenticated={(user, newToken) => {
          setToken(newToken);
          setMe(user);
        }}
        onStatusRefresh={() => void refreshAuthStatus()}
      />
    );
  }

  const displayedMessages = chatSearchResults !== null ? chatSearchResults : activeMessages;

  return (
    <div
      className="flex h-full w-full overflow-hidden relative"
      style={{ backgroundColor: 'var(--bg-sidebar)', color: 'var(--text-primary)' }}
      onClick={() => contextMenu && setContextMenu(null)}
    >
      {/* ===== SIDEBAR ===== */}
      <aside
        className={`flex h-full flex-col border-r shrink-0 relative ${
          activeChatId ? 'hidden md:flex md:w-[clamp(300px,22rem,360px)]' : 'flex w-full md:w-[clamp(300px,22rem,360px)]'
        }`}
        style={{ backgroundColor: 'var(--bg-sidebar)', borderColor: 'var(--border)' }}
      >
        {/* Minimal Sidebar Header */}
        <header
          className="pt-safe shrink-0 border-b"
          style={{ backgroundColor: 'var(--bg-header)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex h-13 items-center gap-1.5 px-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
              style={{ color: 'var(--text-secondary)' }}
              aria-label={t(lang, 'menu')}
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-2 min-w-0 flex-1">
              <ChatLogo size={24} className="shrink-0" />
              <span className="text-base font-bold tracking-tight truncate">Chat</span>
            </div>

            <ThemeSelector theme={theme} onChange={setTheme} lang={lang} compact />
          </div>
        </header>

        {/* Offline / Queue Bar */}
        {(!isOnline || queueCount > 0) && (
          <div
            className="flex items-center justify-between gap-2 px-3 py-1 text-xs font-medium shrink-0"
            style={{
              backgroundColor: !isOnline ? 'color-mix(in srgb, var(--warning) 18%, transparent)' : 'var(--accent-soft)',
              color: !isOnline ? 'var(--warning)' : 'var(--accent)',
            }}
          >
            <span className="flex items-center gap-1.5 truncate">
              {!isOnline ? <WifiOff className="h-3.5 w-3.5 shrink-0" /> : <Clock className="h-3.5 w-3.5 shrink-0" />}
              {!isOnline ? t(lang, 'offline') : `${t(lang, 'queue')}: ${queueCount}`}
            </span>
            {isOnline && queueCount > 0 && (
              <button type="button" onClick={() => void flushSendQueue()} className="underline shrink-0">
                {t(lang, 'retry')}
              </button>
            )}
          </div>
        )}

        {/* Search */}
        <div className="px-2.5 py-2 shrink-0">
          <div className="flex items-center gap-2 rounded-full px-3 h-9" style={{ backgroundColor: 'var(--bg-input)' }}>
            <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={sidebarSearch}
              onChange={(e) => setSidebarSearch(e.target.value)}
              placeholder={t(lang, 'search')}
              className="w-full bg-transparent text-sm outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {sidebarSearch && (
              <button type="button" onClick={() => setSidebarSearch('')} style={{ color: 'var(--text-muted)' }}>
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="grid grid-cols-4 border-b px-1 shrink-0" style={{ borderColor: 'var(--border)' }}>
          {(
            [
              { id: 'all', label: t(lang, 'all') },
              { id: 'direct', label: t(lang, 'direct') },
              { id: 'group', label: t(lang, 'groups') },
              { id: 'people', label: `${t(lang, 'people')} (${users.length})` },
            ] as Array<{ id: SidebarTab; label: string }>
          ).map((tab) => {
            const active = sidebarTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSidebarTab(tab.id)}
                className="relative min-w-0 px-1 py-2 text-[11px] sm:text-xs font-semibold truncate text-center"
                style={{ color: active ? 'var(--accent)' : 'var(--text-secondary)' }}
              >
                {tab.label}
                {active && (
                  <span
                    className="absolute bottom-0 left-1.5 right-1.5 h-[2.5px] rounded-t-full"
                    style={{ backgroundColor: 'var(--accent)' }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto chat-scroll py-1 px-1.5 pb-20">
          {sidebarTab === 'people' ? (
            filteredUsers.length === 0 ? (
              <div className="py-10 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                {t(lang, 'noResults')}
              </div>
            ) : (
              filteredUsers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => void handleOpenDirectWith(u.id)}
                  className="flex w-full items-center gap-3 rounded-2xl px-2.5 py-2 text-left transition-colors"
                  onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = 'var(--bg-hover)')}
                  onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                >
                  <Avatar name={u.displayName} color={u.avatarColor} src={u.avatarUrl} size={42} online={u.online} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{u.displayName}</span>
                      {u.role === 'admin' && (
                        <span className="text-[10px] font-medium shrink-0" style={{ color: 'var(--accent)' }}>
                          admin
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs" style={{ color: u.online ? 'var(--accent)' : 'var(--text-secondary)' }}>
                      {formatLastSeen(u.online, u.lastSeenAt, lang)}
                    </div>
                  </div>
                </button>
              ))
            )
          ) : filteredChats.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 px-4 text-center">
              <div className="text-sm font-medium mb-3" style={{ color: 'var(--text-secondary)' }}>
                {sidebarSearch ? t(lang, 'noResults') : t(lang, 'noChats')}
              </div>
              <button
                type="button"
                onClick={() => setSidebarTab('people')}
                className="rounded-xl px-4 py-1.5 text-xs font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
              >
                {t(lang, 'people')}
              </button>
            </div>
          ) : (
            filteredChats.map((chat) => {
              const active = chat.id === activeChatId;
              const lastMsg = chat.lastMessage;
              const isOwnLast = lastMsg?.senderId === me.id;
              const typingEntry = typingByChat[chat.id] ? Object.values(typingByChat[chat.id])[0] : null;
              return (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => selectChat(chat.id)}
                  className="flex w-full items-center gap-3 rounded-2xl px-2.5 text-left transition-colors"
                  style={{
                    paddingTop: settings.compactMode ? 6 : 9,
                    paddingBottom: settings.compactMode ? 6 : 9,
                    backgroundColor: active ? 'var(--bg-active-chat)' : 'transparent',
                    color: active ? 'var(--text-active-chat)' : 'var(--text-primary)',
                  }}
                >
                  <Avatar
                    name={chat.title}
                    color={chat.avatarColor}
                    src={chat.avatarUrl}
                    size={settings.compactMode ? 38 : 44}
                    online={chat.peerUser?.online}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1 min-w-0">
                        <span className="truncate text-sm font-semibold">{chat.title}</span>
                        {chat.muted && <BellOff className="h-3 w-3 shrink-0 opacity-60" />}
                      </span>
                      <span
                        className="flex items-center gap-0.5 text-[11px] font-mono-num shrink-0"
                        style={{ color: active ? 'rgba(255,255,255,0.85)' : 'var(--text-muted)' }}
                      >
                        {isOwnLast && lastMsg && lastMsg.type !== 'system' && (
                          lastMsg.readByAll ? (
                            <CheckCheck className="h-3.5 w-3.5" style={{ color: active ? '#fff' : 'var(--accent)' }} />
                          ) : (
                            <Check className="h-3.5 w-3.5" />
                          )
                        )}
                        {lastMsg ? formatChatListTime(lastMsg.createdAt, lang) : ''}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span
                        className="truncate chat-preview-text"
                        style={{
                          color: typingEntry
                            ? active ? '#fff' : 'var(--accent)'
                            : active ? 'rgba(255,255,255,0.88)' : 'var(--text-secondary)',
                        }}
                      >
                        {typingEntry ? t(lang, 'typing') : getPreviewText(lastMsg, chat.type === 'group', lang)}
                      </span>
                      {chat.unreadCount > 0 && !active && (
                        <span
                          className="flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-semibold font-mono-num shrink-0"
                          style={{ backgroundColor: chat.muted ? 'var(--text-muted)' : 'var(--accent)', color: '#fff' }}
                        >
                          {chat.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Compose FAB */}
        <div className="absolute bottom-4 right-4 z-20">
          {fabMenuOpen && (
            <div
              className="absolute bottom-14 right-0 w-44 rounded-2xl border p-1 animate-chat-pop"
              style={{ backgroundColor: 'var(--bg-menu)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-menu)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setFabMenuOpen(false);
                  setShowNewGroup(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium"
              >
                <Users className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                {t(lang, 'newGroup')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setFabMenuOpen(false);
                  setSidebarTab('people');
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium"
              >
                <MessageSquarePlus className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                {t(lang, 'writeUser')}
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setFabMenuOpen((v) => !v)}
            className="flex h-12 w-12 items-center justify-center rounded-full shadow-lg active:scale-95 transition-transform"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
            aria-label={t(lang, 'newChat')}
          >
            <MessageSquarePlus className="h-5 w-5" />
          </button>
        </div>
      </aside>

      {/* ===== MAIN CHAT PANE ===== */}
      <main className={`flex flex-1 flex-col h-full min-w-0 chat-wallpaper relative ${activeChatId ? 'flex' : 'hidden md:flex'}`}>
        {!activeChat ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <ChatLogo size={64} className="mb-3" />
            <div
              className="rounded-2xl px-4 py-2 text-xs font-medium backdrop-blur-sm"
              style={{ backgroundColor: 'var(--bg-date-pill)', color: 'var(--text-bubble-system)' }}
            >
              {t(lang, 'pickChat')}
            </div>
          </div>
        ) : (
          <>
            {/* Minimal Chat Header */}
            <header
              className="pt-safe border-b shrink-0 z-20"
              style={{ backgroundColor: 'var(--bg-header)', borderColor: 'var(--border)' }}
            >
              <div className="flex h-13 items-center gap-1.5 px-2 sm:px-3">
                <button
                  type="button"
                  onClick={() => setActiveChatId(null)}
                  className="flex md:hidden h-9 w-9 shrink-0 items-center justify-center rounded-full"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>

                <button
                  type="button"
                  onClick={() => setShowChatInfo(true)}
                  className="flex flex-1 items-center gap-2.5 min-w-0 text-left py-1"
                >
                  <Avatar
                    name={activeChat.title}
                    color={activeChat.avatarColor}
                    src={activeChat.avatarUrl}
                    size={36}
                    online={activeChat.peerUser?.online}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold leading-tight">{activeChat.title}</div>
                    <div
                      className="truncate text-[11px] leading-tight mt-0.5"
                      style={{ color: activeTypingText || activeChat.peerUser?.online ? 'var(--accent)' : 'var(--text-secondary)' }}
                    >
                      {activeTypingText
                        ? activeTypingText
                        : activeChat.type === 'group'
                          ? `${activeChat.members.length}`
                          : activeChat.peerUser
                            ? formatLastSeen(activeChat.peerUser.online, activeChat.peerUser.lastSeenAt, lang)
                            : ''}
                    </div>
                  </div>
                </button>

                <div className="md:hidden">
                  <ThemeSelector theme={theme} onChange={setTheme} lang={lang} compact />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setChatSearchOpen((v) => !v);
                    setChatSearchQuery('');
                    setChatSearchResults(null);
                  }}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                  style={{ color: chatSearchOpen ? 'var(--accent)' : 'var(--text-secondary)' }}
                  title={t(lang, 'searchInChat')}
                >
                  <Search className="h-4.5 w-4.5" />
                </button>

                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={() => setChatMenuOpen((v) => !v)}
                    className="flex h-9 w-9 items-center justify-center rounded-full"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <MoreVertical className="h-4.5 w-4.5" />
                  </button>
                  {chatMenuOpen && (
                    <div
                      className="absolute right-0 top-full mt-1 z-50 w-44 rounded-2xl border p-1 animate-chat-pop"
                      style={{ backgroundColor: 'var(--bg-menu)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-menu)' }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setChatMenuOpen(false);
                          setShowChatInfo(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm"
                      >
                        <Info className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
                        {activeChat.type === 'group' ? t(lang, 'groupInfo') : t(lang, 'userInfo')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleMute(activeChat)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm"
                      >
                        {activeChat.muted ? (
                          <Bell className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
                        ) : (
                          <BellOff className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
                        )}
                        {activeChat.muted ? t(lang, 'unmute') : t(lang, 'mute')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setChatMenuOpen(false);
                          setConfirmClearChatId(activeChat.id);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm"
                        style={{ color: 'var(--danger)' }}
                      >
                        <Trash2 className="h-4 w-4" />
                        {t(lang, 'clearChat')}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            {chatSearchOpen && (
              <div className="flex items-center gap-2 border-b px-3 py-1.5 shrink-0" style={{ backgroundColor: 'var(--bg-header)', borderColor: 'var(--border)' }}>
                <Search className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                <input
                  type="text"
                  autoFocus
                  value={chatSearchQuery}
                  onChange={(e) => setChatSearchQuery(e.target.value)}
                  placeholder={t(lang, 'searchInChat')}
                  className="flex-1 bg-transparent text-sm outline-none"
                  style={{ color: 'var(--text-primary)' }}
                />
                {chatSearchResults !== null && (
                  <span className="text-xs font-mono-num" style={{ color: 'var(--text-muted)' }}>{chatSearchResults.length}</span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setChatSearchOpen(false);
                    setChatSearchQuery('');
                    setChatSearchResults(null);
                  }}
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Messages */}
            <div className="flex-1 overflow-y-auto chat-scroll px-2.5 sm:px-5 py-3">
              <div className={`mx-auto max-w-3xl ${settings.compactMode ? 'space-y-0.5' : 'space-y-1.5'}`}>
                {chatSearchResults === null && hasMoreByChat[activeChat.id] && (
                  <div className="flex justify-center pb-2">
                    <button
                      type="button"
                      onClick={() => void loadOlderMessages()}
                      className="rounded-full px-3.5 py-1 text-xs font-medium backdrop-blur-sm"
                      style={{ backgroundColor: 'var(--bg-date-pill)', color: 'var(--text-bubble-system)' }}
                    >
                      {t(lang, 'loadMore')}
                    </button>
                  </div>
                )}

                {loadingMsgs && activeMessages.length === 0 ? (
                  <div className="flex justify-center py-10">
                    <Loader2 className="h-5 w-5 animate-spin" style={{ color: 'var(--accent)' }} />
                  </div>
                ) : displayedMessages.length === 0 ? (
                  <div className="flex justify-center py-10">
                    <span
                      className="rounded-2xl px-4 py-1.5 text-xs font-medium backdrop-blur-sm"
                      style={{ backgroundColor: 'var(--bg-date-pill)', color: 'var(--text-bubble-system)' }}
                    >
                      {chatSearchResults !== null ? t(lang, 'noResults') : t(lang, 'noMessages')}
                    </span>
                  </div>
                ) : (
                  (() => {
                    // Group consecutive image messages from the same sender within 2 minutes into albums
                    const groups: Array<
                      | { kind: 'single'; msg: MessageDTO }
                      | { kind: 'album'; items: MessageDTO[] }
                    > = [];

                    for (let i = 0; i < displayedMessages.length; i += 1) {
                      const m = displayedMessages[i];
                      if (m.type === 'image' && m.file) {
                        const album: MessageDTO[] = [m];
                        const mDate = formatDateDivider(m.createdAt, lang);
                        while (i + 1 < displayedMessages.length) {
                          const next = displayedMessages[i + 1];
                          const sameSender = next.senderId === m.senderId;
                          const isImage = next.type === 'image' && Boolean(next.file);
                          const sameDate = formatDateDivider(next.createdAt, lang) === mDate;
                          const closeInTime = Math.abs(next.createdAt - album[album.length - 1].createdAt) <= 120_000;
                          if (sameSender && isImage && sameDate && closeInTime) {
                            album.push(next);
                            i += 1;
                          } else {
                            break;
                          }
                        }
                        if (album.length > 1) {
                          groups.push({ kind: 'album', items: album });
                        } else {
                          groups.push({ kind: 'single', msg: m });
                        }
                      } else {
                        groups.push({ kind: 'single', msg: m });
                      }
                    }

                    return groups.map((group, gIdx) => {
                      const msg = group.kind === 'album' ? group.items[0] : group.msg;
                      const lastAlbumMsg = group.kind === 'album' ? group.items[group.items.length - 1] : msg;
                      const prevGroup = gIdx > 0 ? groups[gIdx - 1] : null;
                      const prevMsg = prevGroup
                        ? prevGroup.kind === 'album'
                          ? prevGroup.items[prevGroup.items.length - 1]
                          : prevGroup.msg
                        : null;

                      const dateStr = formatDateDivider(msg.createdAt, lang);
                      const prevDateStr = prevMsg ? formatDateDivider(prevMsg.createdAt, lang) : null;
                      const showDate = dateStr !== prevDateStr;
                      const outgoing = msg.senderId === me.id;
                      const showSenderName =
                        activeChat.type === 'group' &&
                        !outgoing &&
                        msg.type !== 'system' &&
                        (showDate || !prevMsg || prevMsg.senderId !== msg.senderId || prevMsg.type === 'system');

                      if (msg.type === 'system') {
                        return (
                          <React.Fragment key={msg.clientId || msg.id}>
                            {showDate && (
                              <div className="flex justify-center py-1.5">
                                <span
                                  className="rounded-full px-3 py-0.5 text-[11px] font-medium backdrop-blur-sm"
                                  style={{ backgroundColor: 'var(--bg-date-pill)', color: 'var(--text-bubble-system)' }}
                                >
                                  {dateStr}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-center py-0.5">
                              <span
                                className="rounded-2xl px-3 py-0.5 text-center text-[11px] max-w-[85%] backdrop-blur-sm"
                                style={{ backgroundColor: 'var(--bg-bubble-system)', color: 'var(--text-bubble-system)' }}
                              >
                                {msg.text}
                              </span>
                            </div>
                          </React.Fragment>
                        );
                      }

                      const isVideoNote = msg.type === 'video_note';
                      const albumCaption =
                        group.kind === 'album'
                          ? group.items.map((x) => x.text).filter(Boolean).join('\n')
                          : msg.text;
                      const albumLightboxItems: LightboxItem[] | null =
                        group.kind === 'album'
                          ? group.items.map((it) => ({
                              fullUrl: resolveApiUrl(it.file?.url || it.localPreviewUrl || ''),
                              thumbUrl: resolveApiUrl(it.localPreviewUrl || it.file?.thumbUrl || it.file?.url || ''),
                              name: it.file?.originalName,
                            }))
                          : null;

                      return (
                        <React.Fragment key={group.kind === 'album' ? `album-${msg.clientId || msg.id}` : msg.clientId || msg.id}>
                          {showDate && (
                            <div className="flex justify-center py-1.5">
                              <span
                                className="rounded-full px-3 py-0.5 text-[11px] font-medium backdrop-blur-sm"
                                style={{ backgroundColor: 'var(--bg-date-pill)', color: 'var(--text-bubble-system)' }}
                              >
                                {dateStr}
                              </span>
                            </div>
                          )}

                          <div
                            className={`group flex items-end gap-2 animate-msg-in ${outgoing ? 'justify-end' : 'justify-start'}`}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setContextMenu({
                                msg,
                                x: Math.min(window.innerWidth - 210, e.clientX),
                                y: Math.min(window.innerHeight - 250, e.clientY),
                              });
                            }}
                          >
                            {!outgoing && activeChat.type === 'group' && settings.showGroupAvatars && (
                              <div className="w-7 shrink-0">
                                {showSenderName && (
                                  <Avatar name={msg.senderName} color={msg.senderAvatarColor} src={msg.senderAvatarUrl} size={28} />
                                )}
                              </div>
                            )}

                            <div className={`relative flex flex-col max-w-[84%] sm:max-w-[70%] ${outgoing ? 'items-end' : 'items-start'}`}>
                              <div
                                className={`hidden sm:flex items-center gap-0.5 rounded-xl border px-1 py-0.5 absolute top-0 z-10 opacity-0 group-hover:opacity-100 transition-opacity ${
                                  outgoing ? '-left-22' : '-right-22'
                                }`}
                                style={{ backgroundColor: 'var(--bg-menu)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-bubble)' }}
                              >
                                <button type="button" onClick={() => setReplyTo(msg)} className="flex h-6 w-6 items-center justify-center rounded-lg" title={t(lang, 'reply')}>
                                  <Reply className="h-3.5 w-3.5" style={{ color: 'var(--text-secondary)' }} />
                                </button>
                                <button type="button" onClick={() => void handleToggleReaction(msg.id, '👍')} className="flex h-6 w-6 items-center justify-center rounded-lg text-xs">
                                  👍
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setContextMenu({
                                      msg,
                                      x: Math.min(window.innerWidth - 210, rect.left),
                                      y: Math.min(window.innerHeight - 250, rect.bottom + 4),
                                    });
                                  }}
                                  className="flex h-6 w-6 items-center justify-center rounded-lg"
                                >
                                  <MoreVertical className="h-3.5 w-3.5" style={{ color: 'var(--text-secondary)' }} />
                                </button>
                              </div>

                              {isVideoNote && msg.file ? (
                                <VideoNotePlayer
                                  src={msg.localPreviewUrl || msg.file.url}
                                  posterUrl={msg.file.thumbUrl}
                                  durationHint={msg.file.durationSec}
                                  uploadProgress={msg.status === 'sending' ? msg.uploadProgress : undefined}
                                />
                              ) : (
                                <div
                                  onClick={(e) => {
                                    const tag = (e.target as HTMLElement).tagName;
                                    if (window.innerWidth < 640 && !['BUTTON', 'A', 'IMG', 'AUDIO', 'VIDEO'].includes(tag)) {
                                      setContextMenu({
                                        msg,
                                        x: Math.min(window.innerWidth - 210, Math.max(12, e.clientX - 70)),
                                        y: Math.min(window.innerHeight - 250, Math.max(56, e.clientY - 30)),
                                      });
                                    }
                                  }}
                                  className={`rounded-2xl ${
                                    group.kind === 'album'
                                      ? 'p-1.5 w-[min(320px,78vw)]'
                                      : settings.compactMode
                                        ? 'px-3 py-1.5'
                                        : 'px-3.5 py-2'
                                  } ${outgoing ? 'rounded-br-md' : 'rounded-bl-md'}`}
                                  style={
                                    msg.type === 'text' && !msg.replyTo && !msg.file && checkKolobangaOnly(msg.text).isOnly
                                      ? {
                                          backgroundColor: 'transparent',
                                          color: outgoing ? 'var(--text-bubble-out)' : 'var(--text-bubble-in)',
                                        }
                                      : {
                                          backgroundColor: outgoing ? 'var(--bg-bubble-out)' : 'var(--bg-bubble-in)',
                                          color: outgoing ? 'var(--text-bubble-out)' : 'var(--text-bubble-in)',
                                          boxShadow: 'var(--shadow-bubble)',
                                        }
                                  }
                                >
                                  {showSenderName && (
                                    <div className="text-xs font-semibold mb-1 px-1" style={{ color: msg.senderAvatarColor }}>
                                      {msg.senderName}
                                    </div>
                                  )}

                                  {msg.replyTo && (
                                    <div
                                      className="mb-1 rounded-lg px-2 py-0.5 chat-reply-text"
                                      style={{ backgroundColor: 'var(--accent-soft)', boxShadow: 'inset 3px 0 0 var(--accent)' }}
                                    >
                                      <div className="font-semibold truncate" style={{ color: 'var(--accent)' }}>{msg.replyTo.senderName}</div>
                                      <div className="truncate opacity-80">
                                        {msg.replyTo.type === 'voice'
                                          ? t(lang, 'voiceMsg')
                                          : msg.replyTo.type === 'video_note'
                                            ? t(lang, 'videoMsg')
                                            : msg.replyTo.type === 'image'
                                              ? t(lang, 'photo')
                                              : formatKolobangaPreview(msg.replyTo.text) || t(lang, 'file')}
                                      </div>
                                    </div>
                                  )}

                                  {/* Single optimized image with thumbnail preview & lightbox */}
                                  {group.kind === 'single' && msg.type === 'image' && msg.file && (
                                    <div className="mb-1 overflow-hidden rounded-xl relative">
                                      <img
                                        src={resolveApiUrl(msg.localPreviewUrl || msg.file.thumbUrl || msg.file.url)}
                                        alt={msg.file.originalName}
                                        loading="lazy"
                                        decoding="async"
                                        onClick={() =>
                                          setLightbox({
                                            items: [
                                              {
                                                fullUrl: resolveApiUrl(msg.file!.url || msg.localPreviewUrl || ''),
                                                thumbUrl: resolveApiUrl(msg.localPreviewUrl || msg.file!.thumbUrl || msg.file!.url),
                                                name: msg.file!.originalName,
                                              },
                                            ],
                                            index: 0,
                                          })
                                        }
                                        className="max-h-[340px] max-w-full cursor-zoom-in rounded-xl object-cover block"
                                      />
                                      {msg.status === 'sending' && msg.uploadProgress != null && msg.uploadProgress < 100 && (
                                        <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                                          <div className="flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-mono-num text-white">
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                            {msg.uploadProgress}%
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  )}

                                  {/* Grouped photo album: 2–5 grid, 6+ shows 4 tiles with +N overlay */}
                                  {group.kind === 'album' && albumLightboxItems && (() => {
                                    const count = group.items.length;
                                    const visibleItems = count >= 6 ? group.items.slice(0, 4) : group.items;
                                    const extraCount = count >= 6 ? count - 4 : 0;
                                    const gridClass =
                                      count === 5 ? 'grid-cols-6 gap-1' : 'grid-cols-2 gap-1';

                                    return (
                                      <div className={`mb-1 grid overflow-hidden rounded-xl ${gridClass}`}>
                                        {visibleItems.map((it, idx) => {
                                          const spanClass =
                                            count === 3 && idx === 0
                                              ? 'col-span-2 aspect-[16/10]'
                                              : count === 5 && idx < 2
                                                ? 'col-span-3 aspect-square'
                                                : count === 5 && idx >= 2
                                                  ? 'col-span-2 aspect-square'
                                                  : 'aspect-square';
                                          const isOverflowTile = extraCount > 0 && idx === 3;
                                          const thumbSrc = resolveApiUrl(it.localPreviewUrl || it.file!.thumbUrl || it.file!.url);

                                          return (
                                            <button
                                              key={it.clientId || it.id}
                                              type="button"
                                              onClick={() =>
                                                setLightbox({
                                                  items: albumLightboxItems,
                                                  index: idx,
                                                })
                                              }
                                              onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setContextMenu({
                                                  msg: it,
                                                  x: Math.min(window.innerWidth - 210, e.clientX),
                                                  y: Math.min(window.innerHeight - 250, e.clientY),
                                                });
                                              }}
                                              className={`relative overflow-hidden rounded-lg bg-black/10 ${spanClass}`}
                                            >
                                              <img
                                                src={thumbSrc}
                                                alt={it.file?.originalName || ''}
                                                loading="lazy"
                                                decoding="async"
                                                className="h-full w-full object-cover cursor-zoom-in block"
                                              />
                                              {it.status === 'sending' && it.uploadProgress != null && it.uploadProgress < 100 && (
                                                <div className="absolute inset-0 flex items-center justify-center bg-black/35 text-[10px] font-mono-num text-white">
                                                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                                                  {it.uploadProgress}%
                                                </div>
                                              )}
                                              {isOverflowTile && (
                                                <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-white text-xl font-bold backdrop-blur-[1px]">
                                                  +{extraCount}
                                                </div>
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    );
                                  })()}

                                  {group.kind === 'single' && msg.type === 'voice' && msg.file && (
                                    <VoicePlayer
                                      src={msg.localPreviewUrl || msg.file.url}
                                      seed={msg.clientId || String(msg.id)}
                                      durationHint={msg.file.durationSec}
                                      outgoing={outgoing}
                                    />
                                  )}

                                  {group.kind === 'single' && msg.type === 'file' && msg.file && (
                                    msg.file.mimeType.startsWith('video/') || msg.file.category === 'video' ? (
                                      <VideoMessagePlayer
                                        src={msg.localPreviewUrl || msg.file.url}
                                        posterUrl={msg.file.thumbUrl}
                                        durationHint={msg.file.durationSec}
                                        fileName={msg.file.originalName}
                                        uploadProgress={msg.status === 'sending' ? msg.uploadProgress : undefined}
                                      />
                                    ) : (
                                      <a
                                        href={msg.id > 0 ? resolveApiUrl(`${msg.file.url}&download=1`) : undefined}
                                        download={msg.file.originalName}
                                        className="flex items-center gap-2.5 rounded-xl py-0.5 pr-1 min-w-[180px]"
                                      >
                                        <div
                                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                                          style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
                                        >
                                          {msg.status === 'sending' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                          <div className="truncate text-xs font-medium">{msg.file.originalName}</div>
                                          <div className="text-[10px] font-mono-num" style={{ color: 'var(--text-secondary)' }}>
                                            {formatBytes(msg.file.sizeBytes)}
                                          </div>
                                        </div>
                                        {msg.id > 0 && <Download className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />}
                                      </a>
                                    )
                                  )}

                                  {albumCaption && (
                                    <div className={`whitespace-pre-wrap break-words chat-msg-text ${group.kind === 'album' ? 'px-1.5 pt-0.5' : ''}`}>
                                      <MessageText text={albumCaption} />
                                    </div>
                                  )}

                                  <div
                                    className={`mt-0.5 flex items-center justify-end gap-1 text-[10px] font-mono-num select-none ${group.kind === 'album' ? 'px-1.5 pb-0.5' : ''}`}
                                    style={{ color: outgoing ? 'var(--text-time-out)' : 'var(--text-time-in)' }}
                                  >
                                    {group.kind === 'album' && (
                                      <span className="mr-auto opacity-75">{group.items.length} {t(lang, 'photo').toLowerCase()}</span>
                                    )}
                                    {lastAlbumMsg.editedAt && <span className="italic mr-0.5">{t(lang, 'edited')}</span>}
                                    <span>{formatTime(lastAlbumMsg.createdAt)}</span>
                                    {outgoing && (
                                      lastAlbumMsg.status === 'failed' ? (
                                        <button
                                          type="button"
                                          onClick={() => void retryQueuedMessage(lastAlbumMsg.clientId)}
                                          className="flex items-center gap-0.5"
                                          style={{ color: 'var(--danger)' }}
                                          title={lastAlbumMsg.error || t(lang, 'retry')}
                                        >
                                          <AlertCircle className="h-3 w-3" />
                                          <RefreshCw className="h-3 w-3" />
                                        </button>
                                      ) : lastAlbumMsg.status === 'queued' || lastAlbumMsg.status === 'sending' || lastAlbumMsg.id < 0 ? (
                                        <button
                                          type="button"
                                          onClick={() => void retryQueuedMessage(lastAlbumMsg.clientId)}
                                          className="flex items-center gap-0.5"
                                          title={lastAlbumMsg.error || t(lang, 'queue')}
                                        >
                                          <Clock className="h-3 w-3 opacity-80" />
                                        </button>
                                      ) : lastAlbumMsg.readByAll || lastAlbumMsg.status === 'read' ? (
                                        <CheckCheck className="h-3.5 w-3.5" />
                                      ) : (
                                        <Check className="h-3.5 w-3.5" />
                                      )
                                    )}
                                  </div>
                                  {outgoing && lastAlbumMsg.error && (lastAlbumMsg.status === 'failed' || lastAlbumMsg.status === 'queued') && (
                                    <div
                                      className={`mt-1 text-[10px] leading-tight break-words max-w-[260px] ${group.kind === 'album' ? 'px-1.5 pb-1' : ''}`}
                                      style={{ color: 'var(--danger)' }}
                                    >
                                      {lastAlbumMsg.error}
                                    </div>
                                  )}
                                </div>
                              )}

                              {isVideoNote && (
                                <div className="mt-1 flex flex-col items-end gap-0.5">
                                  <div
                                    className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-mono-num backdrop-blur-sm"
                                    style={{ backgroundColor: 'var(--bg-date-pill)', color: 'var(--text-bubble-system)' }}
                                  >
                                    <span>{formatTime(msg.createdAt)}</span>
                                    {outgoing &&
                                      (msg.status === 'failed' ? (
                                        <button
                                          type="button"
                                          onClick={() => void retryQueuedMessage(msg.clientId)}
                                          className="flex items-center gap-0.5"
                                          style={{ color: 'var(--danger)' }}
                                          title={msg.error || t(lang, 'retry')}
                                        >
                                          <AlertCircle className="h-3 w-3" />
                                          <RefreshCw className="h-3 w-3" />
                                        </button>
                                      ) : msg.status === 'queued' || msg.status === 'sending' || msg.id < 0 ? (
                                        <button
                                          type="button"
                                          onClick={() => void retryQueuedMessage(msg.clientId)}
                                          title={msg.error || t(lang, 'queue')}
                                        >
                                          <Clock className="h-3 w-3" />
                                        </button>
                                      ) : msg.readByAll ? (
                                        <CheckCheck className="h-3 w-3" />
                                      ) : (
                                        <Check className="h-3 w-3" />
                                      ))}
                                  </div>
                                  {outgoing && msg.error && (msg.status === 'failed' || msg.status === 'queued') && (
                                    <div
                                      className="rounded-lg px-2 py-0.5 text-[10px] leading-tight break-words max-w-[220px]"
                                      style={{
                                        color: 'var(--danger)',
                                        backgroundColor: 'color-mix(in srgb, var(--danger) 12%, transparent)',
                                      }}
                                    >
                                      {msg.error}
                                    </div>
                                  )}
                                </div>
                              )}

                              {lastAlbumMsg.reactions.length > 0 && (
                                <div className={`mt-1 flex flex-wrap gap-1 ${outgoing ? 'justify-end' : 'justify-start'}`}>
                                  {lastAlbumMsg.reactions.map((r) => (
                                    <button
                                      key={r.emoji}
                                      type="button"
                                      onClick={() => void handleToggleReaction(lastAlbumMsg.id, r.emoji)}
                                      className="flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium active:scale-95 transition-transform"
                                      style={{
                                        backgroundColor: r.me ? 'var(--bg-reaction-active)' : 'var(--bg-reaction)',
                                        color: 'var(--text-primary)',
                                      }}
                                    >
                                      <span>{r.emoji}</span>
                                      <span className="font-mono-num text-[10px]">{r.count}</span>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    });
                  })()
                )}
                <div ref={messagesEndRef} />
              </div>
            </div>

            {(replyTo || editingMsg) && (
              <div className="flex items-center gap-2.5 border-t px-3 py-1.5 shrink-0" style={{ backgroundColor: 'var(--bg-composer)', borderColor: 'var(--border)' }}>
                {editingMsg ? <Edit3 className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} /> : <Reply className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} />}
                <div className="flex-1 min-w-0 text-xs">
                  <div className="font-semibold" style={{ color: 'var(--accent)' }}>
                    {editingMsg ? t(lang, 'editing') : `${t(lang, 'replyTo')}: ${replyTo?.senderName}`}
                  </div>
                  <div className="truncate" style={{ color: 'var(--text-secondary)' }}>
                    {formatKolobangaPreview((editingMsg || replyTo)?.text || '') || t(lang, 'file')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setReplyTo(null);
                    setEditingMsg(null);
                    if (editingMsg) setDraft('');
                  }}
                  style={{ color: 'var(--text-muted)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Composer */}
            <footer className="relative border-t px-2 sm:px-3 py-2 pb-safe shrink-0" style={{ backgroundColor: 'var(--bg-composer)', borderColor: 'var(--border)' }}>
              {emojiOpen && (
                <div className="absolute bottom-full left-2 sm:left-3 mb-2 z-40">
                  <EmojiPicker
                    lang={lang}
                    onSelect={(em) => {
                      setDraft((prev) => prev + em);
                      textareaRef.current?.focus();
                    }}
                  />
                </div>
              )}

              <div className="mx-auto flex max-w-3xl items-end gap-1.5">
                {recordMode ? (
                  <MediaRecorderBar
                    mode={recordMode}
                    lang={lang}
                    locked={recordLocked}
                    slideCancelOffset={slideCancelOffset}
                    slideLockOffset={slideLockOffset}
                    controlRef={recorderControlRef}
                    onCancel={() => {
                      setRecordMode(null);
                      setRecordLocked(true);
                      setSlideCancelOffset(0);
                      setSlideLockOffset(0);
                    }}
                    onRecorded={(blob, dur, mime, thumbBlob, previewDataUrl) =>
                      void handleRecordedMedia(blob, dur, mime, thumbBlob, previewDataUrl)
                    }
                    onError={(m) => pushToast({ title: t(lang, 'recError'), body: m, variant: 'error' })}
                  />
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setEmojiOpen((v) => !v)}
                      className="flex h-10 w-9 shrink-0 items-center justify-center rounded-full"
                      style={{ color: emojiOpen ? 'var(--accent)' : 'var(--text-secondary)' }}
                    >
                      <Smile className="h-5 w-5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex h-10 w-9 shrink-0 items-center justify-center rounded-full"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Paperclip className="h-5 w-5" />
                    </button>
                    <input ref={fileInputRef} type="file" multiple className="hidden" onChange={handleFileSelected} />

                    <div className="flex flex-1 items-center rounded-2xl px-3.5 py-2 min-h-[40px]" style={{ backgroundColor: 'var(--bg-input)' }}>
                      <textarea
                        ref={textareaRef}
                        rows={1}
                        value={draft}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          emitTyping(activeChat.id, 'text');
                          e.target.style.height = 'auto';
                          e.target.style.height = `${Math.min(130, e.target.scrollHeight)}px`;
                        }}
                        onKeyDown={(e) => {
                          const sendTrigger = settings.enterToSend
                            ? e.key === 'Enter' && !e.shiftKey
                            : e.key === 'Enter' && (e.ctrlKey || e.metaKey);
                          if (sendTrigger) {
                            e.preventDefault();
                            void handleSendText();
                          }
                        }}
                        placeholder={t(lang, 'message')}
                        className="w-full resize-none bg-transparent chat-msg-text outline-none max-h-[130px]"
                        style={{ color: 'var(--text-primary)' }}
                      />
                    </div>

                    {draft.trim().length > 0 || editingMsg ? (
                      <button
                        type="button"
                        onClick={() => void handleSendText()}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full active:scale-95 transition-transform"
                        style={{ backgroundColor: 'var(--accent)', color: 'var(--text-on-accent)' }}
                        aria-label={t(lang, 'ok')}
                      >
                        {editingMsg ? <Check className="h-5 w-5" /> : <Send className="h-4.5 w-4.5 ml-0.5" />}
                      </button>
                    ) : (
                      <button
                        key={recModeBump}
                        type="button"
                        onPointerDown={handleRecButtonPointerDown}
                        onContextMenu={(e) => e.preventDefault()}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full active:scale-95 transition-transform select-none animate-chat-pop"
                        style={{
                          backgroundColor: 'var(--accent)',
                          color: 'var(--text-on-accent)',
                          touchAction: 'none',
                        }}
                        title={
                          preferredRecButton === 'voice'
                            ? lang === 'ru'
                              ? 'Нажатие — видеокружок, удержание — запись голоса'
                              : lang === 'es'
                                ? 'Toque — video, mantener — audio'
                                : 'Tap to switch to video, hold to record voice'
                            : lang === 'ru'
                              ? 'Нажатие — голосовое, удержание — запись видео'
                              : lang === 'es'
                                ? 'Toque — audio, mantener — video'
                                : 'Tap to switch to voice, hold to record video'
                        }
                        aria-label={preferredRecButton === 'voice' ? t(lang, 'voiceMsg') : t(lang, 'videoMsg')}
                      >
                        {preferredRecButton === 'voice' ? (
                          <Mic className="h-5 w-5" />
                        ) : (
                          <Video className="h-5 w-5" />
                        )}
                      </button>
                    )}
                  </>
                )}
              </div>
            </footer>
          </>
        )}
      </main>

      {/* ===== DRAWER ===== */}
      {drawerOpen && (
        <div onClick={() => setDrawerOpen(false)} className="fixed inset-0 z-[80] flex bg-black/45 backdrop-blur-[1px]">
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-[270px] flex-col border-r shadow-2xl animate-chat-pop"
            style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)' }}
          >
            <div className="p-4 border-b" style={{ borderColor: 'var(--border)', backgroundColor: 'var(--accent-soft)' }}>
              <Avatar name={me.displayName} color={me.avatarColor} src={me.avatarUrl} size={52} online={wsConnected} />
              <div className="mt-2.5 text-sm font-bold truncate">{me.displayName}</div>
              <div className="text-xs truncate" style={{ color: 'var(--text-secondary)' }}>@{me.username}</div>
            </div>

            <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setShowProfile(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium"
              >
                <Settings className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                {t(lang, 'settings')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setShowNewGroup(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium"
              >
                <Users className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                {t(lang, 'newGroup')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setSidebarTab('people');
                  setActiveChatId(null);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium"
              >
                <MessageSquarePlus className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                {t(lang, 'people')} ({users.length})
              </button>
              {me.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setShowAdmin(true);
                  }}
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium"
                >
                  <Shield className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                  {t(lang, 'adminPanel')}
                </button>
              )}

              {/* Quick Language Switch */}
              <div className="px-3 pt-3 pb-1">
                <div className="grid grid-cols-3 gap-1 rounded-xl p-1" style={{ backgroundColor: 'var(--bg-input)' }}>
                  {(['ru', 'en', 'es'] as Lang[]).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => updateSettings({ language: code })}
                      className="rounded-lg py-1 text-xs font-semibold"
                      style={{
                        backgroundColor: lang === code ? 'var(--bg-modal)' : 'transparent',
                        color: lang === code ? 'var(--accent)' : 'var(--text-secondary)',
                      }}
                    >
                      {LANG_LABELS[code]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 px-2">
                <PWAInstallButton lang={lang} fullWidth />
              </div>
            </nav>

            <div className="border-t px-4 py-3 text-[11px] flex items-center justify-between" style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}>
              <span>Chat</span>
              <span style={{ color: wsConnected ? 'var(--success)' : 'var(--warning)' }}>
                {wsConnected ? t(lang, 'online') : t(lang, 'reconnecting')}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ===== CONTEXT MENU ===== */}
      {contextMenu && (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            left: Math.max(8, contextMenu.x),
            top: Math.max(8, contextMenu.y),
            backgroundColor: 'var(--bg-menu)',
            borderColor: 'var(--border)',
            boxShadow: 'var(--shadow-menu)',
          }}
          className="fixed z-[95] w-52 rounded-2xl border p-1.5 animate-chat-pop"
        >
          {contextMenu.msg.id > 0 && (
            <div className="flex items-center justify-between px-1 py-1 border-b mb-1" style={{ borderColor: 'var(--border)' }}>
              {QUICK_REACTIONS.slice(0, 6).map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void handleToggleReaction(contextMenu.msg.id, emoji)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-base hover:scale-125 transition-transform"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setReplyTo(contextMenu.msg);
              setContextMenu(null);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-1.5 text-sm"
          >
            <Reply className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
            {t(lang, 'reply')}
          </button>
          {contextMenu.msg.text && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(contextMenu.msg.text);
                setContextMenu(null);
                pushToast({ title: t(lang, 'copied'), body: '' });
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-1.5 text-sm"
            >
              <Copy className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
              {t(lang, 'copy')}
            </button>
          )}
          {canEditMessage(contextMenu.msg) && (
            <button
              type="button"
              onClick={() => handleStartEdit(contextMenu.msg)}
              className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-sm"
            >
              <span className="flex items-center gap-2.5">
                <Edit3 className="h-4 w-4" style={{ color: 'var(--accent)' }} />
                {t(lang, 'edit')}
              </span>
              <span className="text-[10px] font-mono-num" style={{ color: 'var(--text-muted)' }}>
                {Math.max(1, Math.ceil((EDIT_WINDOW_MS - (Date.now() - contextMenu.msg.createdAt)) / 60000))}m
              </span>
            </button>
          )}
          {canDeleteMessage(contextMenu.msg) && (
            <button
              type="button"
              onClick={() => void handleDeleteMessage(contextMenu.msg)}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-1.5 text-sm"
              style={{ color: 'var(--danger)' }}
            >
              <Trash2 className="h-4 w-4" />
              {t(lang, 'delete')}
            </button>
          )}
        </div>
      )}

      {/* ===== CLEAR CHAT CONFIRM ===== */}
      {confirmClearChatId && (
        <div onClick={() => setConfirmClearChatId(null)} className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl border p-5 animate-chat-pop"
            style={{ backgroundColor: 'var(--bg-modal)', borderColor: 'var(--border)', boxShadow: 'var(--shadow-menu)' }}
          >
            <h3 className="text-base font-semibold">{t(lang, 'clearConfirmTitle')}</h3>
            <p className="mt-1.5 text-xs" style={{ color: 'var(--text-secondary)' }}>{t(lang, 'clearConfirmBody')}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmClearChatId(null)} className="rounded-xl px-3.5 py-2 text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                {t(lang, 'cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleClearChatConfirmed(confirmClearChatId)}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-white"
                style={{ backgroundColor: 'var(--danger)' }}
              >
                {t(lang, 'clear')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===== LIGHTBOX ===== */}
      {lightbox && lightbox.items[lightbox.index] && (() => {
        const current = lightbox.items[lightbox.index];
        const hasMultiple = lightbox.items.length > 1;
        return (
          <div
            onClick={() => setLightbox(null)}
            className="fixed inset-0 z-[110] flex flex-col items-center justify-center bg-black/90 p-3 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed left-0 right-0 flex items-center justify-between px-4 z-10"
              style={{ top: 'max(0.75rem, calc(env(safe-area-inset-top) + 0.5rem))' }}
            >
              <div className="rounded-full bg-white/15 px-3 py-1 text-xs font-mono-num text-white backdrop-blur-sm">
                {lightbox.index + 1} / {lightbox.items.length}
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={current.fullUrl}
                  download={current.name || 'image'}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
                  title={t(lang, 'save')}
                >
                  <Download className="h-4.5 w-4.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {hasMultiple && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightbox((prev) =>
                    prev ? { ...prev, index: (prev.index - 1 + prev.items.length) % prev.items.length } : null
                  );
                }}
                className="fixed left-3 top-1/2 -translate-y-1/2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
            )}

            <img
              src={current.fullUrl}
              alt={current.name || ''}
              onClick={(e) => e.stopPropagation()}
              className="max-h-[86vh] max-w-[92vw] rounded-xl object-contain select-none"
            />

            {hasMultiple && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLightbox((prev) =>
                    prev ? { ...prev, index: (prev.index + 1) % prev.items.length } : null
                  );
                }}
                className="fixed right-3 top-1/2 -translate-y-1/2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            )}
          </div>
        );
      })()}

      {/* ===== TOASTS ===== */}
      <div
        className="fixed z-[120] flex flex-col gap-2 w-[min(300px,calc(100vw-2rem))] pointer-events-none"
        style={{
          top: 'max(1rem, calc(env(safe-area-inset-top) + 0.5rem))',
          right: 'max(1rem, env(safe-area-inset-right))',
        }}
      >
        {toasts.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              if (item.chatId) selectChat(item.chatId);
              setToasts((prev) => prev.filter((x) => x.id !== item.id));
            }}
            className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border p-3 text-left animate-chat-pop"
            style={{
              backgroundColor: 'var(--bg-menu)',
              borderColor: item.variant === 'error' ? 'var(--danger)' : 'var(--border)',
              boxShadow: 'var(--shadow-menu)',
            }}
          >
            {item.variant === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--danger)' }} />
            ) : (
              <ChatLogo size={26} className="shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <div className="truncate text-xs font-semibold">{item.title}</div>
              {item.body && <div className="truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>{item.body}</div>}
            </div>
          </button>
        ))}
      </div>

      {/* ===== MODALS ===== */}
      {showNewGroup && (
        <NewGroupModal
          users={users}
          me={me}
          lang={lang}
          onClose={() => setShowNewGroup(false)}
          onCreated={(chat) => {
            setChats((prev) => (prev.some((c) => c.id === chat.id) ? prev : [chat, ...prev]));
            selectChat(chat.id);
          }}
        />
      )}

      {showChatInfo && activeChat && (
        <ChatInfoModal
          chat={activeChat}
          users={users}
          me={me}
          lang={lang}
          onClose={() => setShowChatInfo(false)}
          onUpdated={(updated) => setChats((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))}
          onClearChat={(id) => {
            setShowChatInfo(false);
            setConfirmClearChatId(id);
          }}
          onDeleteChat={(id) => void handleDeleteChat(id)}
        />
      )}

      {showProfile && (
        <ProfileModal
          me={me}
          theme={theme}
          onThemeChange={setTheme}
          settings={settings}
          onSettingsChange={updateSettings}
          onClose={() => setShowProfile(false)}
          onUpdated={(u) => setMe(u)}
          onLogout={() => void handleLogout()}
        />
      )}

      {showAdmin && me.role === 'admin' && (
        <AdminModal
          users={users}
          me={me}
          lang={lang}
          onClose={() => setShowAdmin(false)}
          onUsersRefresh={() => {
            void loadUsers();
            void loadChats();
          }}
        />
      )}
    </div>
  );
}
