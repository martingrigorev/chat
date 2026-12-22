import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { t, type Lang } from '../lib/i18n';
import { KOLOBANGA_LIST, KolobangaIcon } from './Kolobanga';

const EMOJI_CATEGORIES = [
  {
    id: 'smileys',
    key: 'emojiSmileys' as const,
    icon: '😀',
    items: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊', '😇', '🥰', '😍', '🤩',
      '😘', '😗', '😚', '😙', '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🫡', '🤐',
      '🤨', '😐', '😑', '😶', '🫥', '😏', '😒', '🙄', '😬', '😮‍💨', '🤥', '😌', '😔', '😪', '🤤', '😴',
      '😷', '🤒', '🤕', '🤢', '🤮', '🤧', '🥵', '🥶', '🥴', '😵', '😵‍💫', '🤯', '🤠', '🥳', '🥸', '😎',
      '🤓', '🧐', '😕', '🫤', '😟', '🙁', '☹️', '😮', '😯', '😲', '😳', '🥺', '🥹', '😦', '😧', '😨',
      '😰', '😥', '😢', '😭', '😱', '😖', '😣', '😞', '😓', '😩', '😫', '🥱', '😤', '😡', '😠', '🤬',
      '😈', '👿', '💀', '☠️', '💩', '🤡', '👹', '👺', '👻', '👽', '👾', '🤖', '😺', '😸', '😹', '😻',
      '😼', '😽', '🙀', '😿', '😾', '🙈', '🙉', '🙊',
    ],
  },
  {
    id: 'gestures',
    key: 'emojiGestures' as const,
    icon: '👍',
    items: [
      '👋', '🤚', '🖐️', '✋', '🖖', '🫱', '🫲', '👌', '🤌', '🤏', '✌️', '🤞', '🫰', '🤟', '🤘', '🤙',
      '👈', '👉', '👆', '🖕', '👇', '☝️', '🫵', '👍', '👎', '✊', '👊', '🤛', '🤜', '👏', '🙌', '🫶',
      '👐', '🤲', '🤝', '🙏', '✍️', '💅', '🤳', '💪', '🦾', '🦵', '👂', '👃', '🧠', '👀', '👁️', '👅',
      '👄', '💋', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❤️‍🔥', '❤️‍🩹', '❣️', '💕',
      '💞', '💓', '💗', '💖', '💘', '💝', '💟', '💌', '💯', '💢', '💥', '💫', '💦', '💨', '💤', '🫂',
    ],
  },
  {
    id: 'animals',
    key: 'emojiAnimals' as const,
    icon: '🐱',
    items: [
      '🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐻‍❄️', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵',
      '🙈', '🙉', '🙊', '🐔', '🐧', '🐦', '🐤', '🦆', '🦅', '🦉', '🦇', '🐺', '🐗', '🐴', '🦄', '🐝',
      '🪱', '🐛', '🦋', '🐌', '🐞', '🐜', '🪰', '🐢', '🐍', '🦎', '🦖', '🦕', '🐙', '🦑', '🦀', '🐡',
      '🐠', '🐟', '🐬', '🐳', '🦈', '🐊', '🦓', '🦍', '🐘', '🦒', '🦘', '🌵', '🎄', '🌲', '🌳', '🌴',
      '🌱', '🌿', '🍀', '🍁', '🍂', '🍃', '🌺', '🌻', '🌹', '🌷', '🌸', '☀️', '🌙', '⭐', '🌈', '❄️',
    ],
  },
  {
    id: 'food',
    key: 'emojiFood' as const,
    icon: '🍕',
    items: [
      '🍏', '🍎', '🍐', '🍊', '🍋', '🍌', '🍉', '🍇', '🍓', '🫐', '🍈', '🍒', '🍑', '🥭', '🍍', '🥥',
      '🥝', '🍅', '🥑', '🥦', '🥒', '🌶️', '🌽', '🥕', '🧄', '🧅', '🥔', '🥐', '🥯', '🍞', '🥖', '🧀',
      '🥚', '🍳', '🥞', '🧇', '🥓', '🥩', '🍗', '🍖', '🌭', '🍔', '🍟', '🍕', '🌮', '🌯', '🥗', '🍝',
      '🍜', '🍲', '🍛', '🍣', '🍱', '🍤', '🍙', '🍚', '🍦', '🍧', '🍨', '🍩', '🍪', '🎂', '🍰', '🧁',
      '🍫', '🍬', '🍭', '☕', '🍵', '🧋', '🥤', '🍺', '🍻', '🥂', '🍷', '🥃', '🍸', '🍹', '🍾',
    ],
  },
  {
    id: 'activity',
    key: 'emojiActivity' as const,
    icon: '⚽',
    items: [
      '⚽', '🏀', '🏈', '⚾', '🥎', '🎾', '🏐', '🏉', '🥏', '🎱', '🏓', '🏸', '🏒', '🥅', '⛳', '🏹',
      '🎣', '🥊', '🥋', '🛹', '🛼', '⛷️', '🏂', '🏋️', '🤸', '🏊', '🚴', '🏆', '🥇', '🥈', '🥉', '🏅',
      '🎖️', '🎫', '🎭', '🎨', '🎬', '🎤', '🎧', '🎼', '🎹', '🥁', '🎷', '🎺', '🎸', '🎻', '🎲', '♟️',
      '🎯', '🎳', '🎮', '🕹️', '🧩', '🚗', '🚕', '🚌', '🏎️', '🚲', '🛵', '✈️', '🚀', '🛸', '🚢', '🏖️',
    ],
  },
  {
    id: 'objects',
    key: 'emojiObjects' as const,
    icon: '🔥',
    items: [
      '🔥', '✨', '🌟', '⚡', '🎉', '🎊', '🎈', '🎁', '🎂', '🎀', '💡', '🔦', '🕯️', '📱', '💻', '🖥️',
      '⌨️', '🖱️', '📷', '📹', '🎥', '📺', '📻', '⏰', '⌚', '🔋', '🔌', '💾', '💿', '📁', '📂', '📄',
      '📝', '✏️', '🖊️', '📌', '📎', '🔒', '🔓', '🔑', '🔨', '🛠️', '⚙️', '🧲', '💰', '💵', '💳', '🛒',
      '🏠', '🏢', '🏥', '✅', '❌', '❓', '❗', '⚠️', '🚫', '🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '⚫',
      '⚪', '🏁', '🚩', '🔔', '🔕', '💬', '💭', '❤️', '🎵', '🎶', '♻️', '➕', '➖', 'ℹ️', '🆕', '🆒',
    ],
  },
];

export const EmojiPicker: React.FC<{ lang: Lang; onSelect: (emoji: string) => void }> = ({
  lang,
  onSelect,
}) => {
  const [activeCat, setActiveCat] = useState<string>('kolobanga');
  const [query, setQuery] = useState('');

  const q = query.trim().toLowerCase();

  const filteredKb = useMemo(() => {
    if (!q) return KOLOBANGA_LIST;
    return KOLOBANGA_LIST.filter(
      (k) => k.id.includes(q) || k.ru.toLowerCase().includes(q) || k.en.toLowerCase().includes(q)
    );
  }, [q]);

  const currentEmojiCat = EMOJI_CATEGORIES.find((c) => c.id === activeCat) || EMOJI_CATEGORIES[0];

  return (
    <div
      className="w-[318px] max-w-[calc(100vw-1.5rem)] rounded-2xl border overflow-hidden animate-chat-pop"
      style={{
        backgroundColor: 'var(--bg-menu)',
        borderColor: 'var(--border)',
        boxShadow: 'var(--shadow-menu)',
      }}
    >
      {/* Category Tabs */}
      <div
        className="flex items-center gap-0.5 border-b px-1.5 py-1.5 overflow-x-auto"
        style={{ borderColor: 'var(--border)' }}
      >
        <button
          type="button"
          onClick={() => {
            setActiveCat('kolobanga');
            setQuery('');
          }}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors"
          style={{ backgroundColor: activeCat === 'kolobanga' ? 'var(--accent-soft)' : 'transparent' }}
          title={t(lang, 'kolobanga')}
        >
          <KolobangaIcon id="wink" size={22} />
        </button>
        {EMOJI_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => {
              setActiveCat(cat.id);
              setQuery('');
            }}
            className="flex h-8 flex-1 min-w-[30px] items-center justify-center rounded-xl text-base transition-colors"
            style={{ backgroundColor: cat.id === activeCat ? 'var(--accent-soft)' : 'transparent' }}
            title={t(lang, cat.key)}
          >
            {cat.icon}
          </button>
        ))}
      </div>

      {/* Compact search for Kolobanga */}
      {activeCat === 'kolobanga' && (
        <div className="px-2 pt-2 pb-1">
          <div
            className="flex items-center gap-1.5 rounded-xl px-2.5 py-1"
            style={{ backgroundColor: 'var(--bg-input)' }}
          >
            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t(lang, 'kolobanga')}
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                style={{ color: 'var(--text-muted)' }}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className="px-2.5 pt-1.5 pb-1 text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
        {activeCat === 'kolobanga'
          ? `${t(lang, 'kolobanga')} (${filteredKb.length})`
          : `${t(lang, currentEmojiCat.key)} (${currentEmojiCat.items.length})`}
      </div>

      {activeCat === 'kolobanga' ? (
        <div className="grid grid-cols-6 gap-1 max-h-56 overflow-y-auto chat-scroll p-2 pt-0.5">
          {filteredKb.map((k) => (
            <button
              key={k.id}
              type="button"
              onClick={() => onSelect(k.token)}
              className="flex h-11 w-full items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 hover:scale-110 active:scale-95 transition-transform"
              title={lang === 'ru' ? k.ru.split(' ')[0] : k.en.split(' ')[0]}
            >
              <KolobangaIcon id={k.id} size={34} />
            </button>
          ))}
          {filteredKb.length === 0 && (
            <div className="col-span-6 py-6 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              {t(lang, 'noResults')}
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-8 gap-0.5 max-h-56 overflow-y-auto chat-scroll p-2 pt-0.5">
          {currentEmojiCat.items.map((emoji, idx) => (
            <button
              key={`${emoji}-${idx}`}
              type="button"
              onClick={() => onSelect(emoji)}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-xl hover:scale-115 active:scale-95 transition-transform"
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
