import React, { useState } from 'react';
import { getInitials } from '../lib/format';
import { resolveApiUrl } from '../lib/api';

/** Simplified flat minimal vector logo */
export const ChatLogo: React.FC<{ size?: number; className?: string }> = ({
  size = 32,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 512 512"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-label="Chat"
  >
    <rect width="512" height="512" rx="116" fill="#2B9CF0" />
    <path
      d="M256 120c79.5 0 144 60 144 134s-64.5 134-144 134h-96c-17.7 0-32-14.3-32-32V254c0-74 64.5-134 128-134z"
      fill="#FFFFFF"
    />
  </svg>
);

interface AvatarProps {
  name: string;
  color: string;
  src?: string | null;
  size?: number;
  online?: boolean;
  className?: string;
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  color,
  src,
  size = 44,
  online,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);
  const resolved = src ? resolveApiUrl(src) : null;
  const fontSize = Math.max(11, Math.round(size * 0.36));

  return (
    <div
      className={`relative shrink-0 select-none ${className}`}
      style={{ width: size, height: size }}
    >
      {resolved && !imgError ? (
        <img
          src={resolved}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="h-full w-full rounded-full object-cover"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center rounded-full font-semibold text-white"
          style={{
            backgroundColor: color,
            fontSize,
          }}
        >
          {getInitials(name)}
        </div>
      )}
      {online && (
        <span
          className="absolute bottom-0 right-0 rounded-full border-2"
          style={{
            width: Math.max(10, Math.round(size * 0.27)),
            height: Math.max(10, Math.round(size * 0.27)),
            backgroundColor: 'var(--success)',
            borderColor: 'var(--bg-sidebar)',
          }}
        />
      )}
    </div>
  );
};
