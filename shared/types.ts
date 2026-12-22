export type UserRole = 'admin' | 'user';
export type ChatType = 'direct' | 'group';
export type MessageType = 'text' | 'image' | 'file' | 'voice' | 'video_note' | 'system';
export type SendStatus = 'queued' | 'sending' | 'sent' | 'read' | 'failed';
export type ThemeId = 'light' | 'capuccino' | 'dark' | 'coffee' | 'dracula' | 'monokai' | 'nord' | 'midnight';

export interface UserDTO {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  avatarColor: string;
  avatarUrl: string | null;
  bio: string;
  online: boolean;
  lastSeenAt: number;
  createdAt: number;
}

export interface FileAttachmentDTO {
  id: string;
  category: 'images' | 'voice' | 'video' | 'files' | 'avatars';
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  url: string;
  thumbUrl?: string | null;
}

export interface ReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
  me: boolean;
}

export interface ReplyPreview {
  id: number;
  senderId: string;
  senderName: string;
  type: MessageType;
  text: string;
}

export interface MessageDTO {
  id: number;
  clientId: string;
  chatId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  senderAvatarColor: string;
  senderAvatarUrl: string | null;
  type: MessageType;
  text: string;
  replyToId: number | null;
  replyTo: ReplyPreview | null;
  file: FileAttachmentDTO | null;
  reactions: ReactionSummary[];
  createdAt: number;
  editedAt: number | null;
  readByAll?: boolean;
  // Client-only optimistic queue fields
  status?: SendStatus;
  error?: string;
  localPreviewUrl?: string;
  uploadProgress?: number;
}

export interface ChatMemberDTO {
  userId: string;
  username: string;
  displayName: string;
  role: 'owner' | 'member';
  userRole: UserRole;
  avatarColor: string;
  avatarUrl: string | null;
  online: boolean;
  lastSeenAt: number;
  lastReadMessageId: number;
  muted: boolean;
}

export interface ChatDTO {
  id: string;
  type: ChatType;
  title: string;
  description: string;
  avatarColor: string;
  avatarUrl: string | null;
  createdBy: string | null;
  muted: boolean;
  unreadCount: number;
  peerUser: UserDTO | null;
  members: ChatMemberDTO[];
  lastMessage: MessageDTO | null;
  createdAt: number;
  updatedAt: number;
}

export interface StorageStatsDTO {
  dataDir: string;
  dbSizeBytes: number;
  uploads: {
    images: { count: number; bytes: number };
    voice: { count: number; bytes: number };
    video: { count: number; bytes: number };
    files: { count: number; bytes: number };
    avatars: { count: number; bytes: number };
  };
  cache: {
    thumbnails: { count: number; bytes: number };
    temp: { count: number; bytes: number };
    downloads: { count: number; bytes: number };
  };
  totalBytes: number;
}

export interface PasskeyDTO {
  id: string;
  deviceName: string;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface SecurityStatusDTO {
  totpEnabled: boolean;
  backupCodesLeft: number;
  passkeys: PasskeyDTO[];
}

export const EDIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👏', '🎉'];
