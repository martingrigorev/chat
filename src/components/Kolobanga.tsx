import React, { useEffect, useState } from 'react';

export interface KolobangaDef {
  id: string;
  token: string;
  fallback: string;
  ru: string;
  en: string;
}

// Complete 101-smiley official HD Kolobanga pack (light & dark skins in /public/kolobanga/)
export const KOLOBANGA_LIST: KolobangaDef[] = [
  { id: 'smile', token: ':kb_smile:', fallback: '🙂', ru: 'улыбка привет', en: 'smile happy' },
  { id: 'biggrin', token: ':kb_biggrin:', fallback: '😁', ru: 'широкая улыбка зубы радость', en: 'biggrin grin happy' },
  { id: 'wink', token: ':kb_wink:', fallback: '😉', ru: 'подмигивание флирт', en: 'wink' },
  { id: 'lol', token: ':kb_lol:', fallback: '😂', ru: 'смех лол хаха ржу', en: 'lol laugh haha' },
  { id: 'rofl', token: ':kb_rofl:', fallback: '🤣', ru: 'хохот катаюсь валяюсь', en: 'rofl laugh floor' },
  { id: 'hysteric', token: ':kb_hysteric:', fallback: '😆', ru: 'истерика дикий смех', en: 'hysteric laugh crazy' },
  { id: 'i-m_so_happy', token: ':kb_i-m_so_happy:', fallback: '😄', ru: 'счастье рад доволен', en: 'happy joy yay' },
  { id: 'yahoo', token: ':kb_yahoo:', fallback: '🤩', ru: 'ура восторг яху', en: 'yahoo hooray excited' },
  { id: 'blush', token: ':kb_blush:', fallback: '😊', ru: 'смущение румянец милый', en: 'blush shy cute' },
  { id: 'pleasantry', token: ':kb_pleasantry:', fallback: '☺️', ru: 'любезность нежность скромно', en: 'pleasantry warm' },
  { id: 'angel', token: ':kb_angel:', fallback: '😇', ru: 'ангел нимб добрый', en: 'angel halo innocent' },
  { id: 'dirol', token: ':kb_dirol:', fallback: '😎', ru: 'крутой очки дирол', en: 'cool sunglasses dirol' },
  { id: 'big_boss', token: ':kb_big_boss:', fallback: '🤵', ru: 'босс шеф начальник крутой', en: 'big boss chief' },
  { id: 'new_russian', token: ':kb_new_russian:', fallback: '🤑', ru: 'новый русский пальцы деньги', en: 'new russian rich money' },
  { id: 'king', token: ':kb_king:', fallback: '🤴', ru: 'король корона царь', en: 'king crown royal' },
  { id: 'wizard', token: ':kb_wizard:', fallback: '🧙', ru: 'маг волшебник колдун', en: 'wizard magic' },
  { id: 'heart', token: ':kb_heart:', fallback: '❤️', ru: 'сердце любовь', en: 'heart love' },
  { id: 'give_heart2', token: ':kb_give_heart2:', fallback: '😍', ru: 'любовь дарю сердце', en: 'give heart love' },
  { id: 'give_rose', token: ':kb_give_rose:', fallback: '🌹', ru: 'роза цветок дарю', en: 'give rose flower' },
  { id: 'air_kiss', token: ':kb_air_kiss:', fallback: '😘', ru: 'воздушный поцелуй чмок', en: 'air kiss love' },
  { id: 'kiss2', token: ':kb_kiss2:', fallback: '😗', ru: 'поцелуй чмок', en: 'kiss' },
  { id: 'kiss3', token: ':kb_kiss3:', fallback: '😚', ru: 'поцелуи страсть', en: 'kiss love' },
  { id: 'flirt', token: ':kb_flirt:', fallback: '😏', ru: 'флирт кокетство', en: 'flirt' },
  { id: 'tender', token: ':kb_tender:', fallback: '🥰', ru: 'нежность милота', en: 'tender sweet' },
  { id: 'girl_in_love', token: ':kb_girl_in_love:', fallback: '😍', ru: 'девушка влюблена любовь', en: 'girl in love' },
  { id: 'hi', token: ':kb_hi:', fallback: '👋', ru: 'привет здрасьте машу', en: 'hi hello wave' },
  { id: 'preved', token: ':kb_preved:', fallback: '🙌', ru: 'превед привет медвед', en: 'preved hi hello' },
  { id: 'bye', token: ':kb_bye:', fallback: '👋', ru: 'пока до свидания', en: 'bye goodbye' },
  { id: 'bb', token: ':kb_bb:', fallback: '👋', ru: 'бай бб пока', en: 'bb bye' },
  { id: 'friends', token: ':kb_friends:', fallback: '🤗', ru: 'друзья дружба обнимашки', en: 'friends hug' },
  { id: 'clapping', token: ':kb_clapping:', fallback: '👏', ru: 'аплодисменты браво хлопки', en: 'clap applause bravo' },
  { id: 'good', token: ':kb_good:', fallback: '👍', ru: 'класс лайк супер хорошо', en: 'good like thumbs up' },
  { id: 'bad', token: ':kb_bad:', fallback: '👎', ru: 'плохо дизлайк фу', en: 'bad dislike thumbs down' },
  { id: 'ok', token: ':kb_ok:', fallback: '👌', ru: 'окей отлично ок', en: 'ok fine' },
  { id: 'yes3', token: ':kb_yes3:', fallback: '✅', ru: 'да согласен кивает', en: 'yes agree nod' },
  { id: 'yess', token: ':kb_yess:', fallback: '🎉', ru: 'йес даа ура', en: 'yess victory' },
  { id: 'nea', token: ':kb_nea:', fallback: '🙅', ru: 'неа нет отказ', en: 'no nope nea' },
  { id: 'this', token: ':kb_this:', fallback: '👆', ru: 'вот это точно', en: 'this point' },
  { id: 'victory', token: ':kb_victory:', fallback: '✌️', ru: 'победа виктория мир', en: 'victory peace' },
  { id: 'thank_you2', token: ':kb_thank_you2:', fallback: '🙏', ru: 'спасибо благодарю', en: 'thank you thanks' },
  { id: 'pardon', token: ':kb_pardon:', fallback: '🙇', ru: 'пардон простите', en: 'pardon excuse' },
  { id: 'sorry2', token: ':kb_sorry2:', fallback: '😔', ru: 'извини прости сорян', en: 'sorry apologize' },
  { id: 'curtsey', token: ':kb_curtsey:', fallback: '💃', ru: 'реверанс поклон', en: 'curtsey bow' },
  { id: 'dance4', token: ':kb_dance4:', fallback: '🕺', ru: 'танцы танцую пляска', en: 'dance party' },
  { id: 'party2', token: ':kb_party2:', fallback: '🥳', ru: 'праздник вечеринка', en: 'party celebrate' },
  { id: 'drinks', token: ':kb_drinks:', fallback: '🍻', ru: 'напитки тост пиво чок', en: 'drinks beer cheer' },
  { id: 'music', token: ':kb_music:', fallback: '🎵', ru: 'музыка наушники песня', en: 'music song headphones' },
  { id: 'popcorn1', token: ':kb_popcorn1:', fallback: '🍿', ru: 'попкорн кино смотрю', en: 'popcorn movie watch' },
  { id: 'beach', token: ':kb_beach:', fallback: '🏖️', ru: 'пляж отдых отпуск море', en: 'beach vacation sun' },
  { id: 'gamer4', token: ':kb_gamer4:', fallback: '🎮', ru: 'геймер игра джойстик', en: 'gamer game play' },
  { id: 'training1', token: ':kb_training1:', fallback: '💪', ru: 'спорт тренировка качалка', en: 'training gym workout' },
  { id: 'smoke', token: ':kb_smoke:', fallback: '🚬', ru: 'курю перекур', en: 'smoke break' },
  { id: 'mail1', token: ':kb_mail1:', fallback: '✉️', ru: 'почта письмо сообщение', en: 'mail email letter' },
  { id: 'search', token: ':kb_search:', fallback: '🔍', ru: 'поиск лупа ищу', en: 'search find' },
  { id: 'focus', token: ':kb_focus:', fallback: '🤓', ru: 'фокус внимание очки', en: 'focus glasses' },
  { id: 'paint2', token: ':kb_paint2:', fallback: '🎨', ru: 'рисую краски арт', en: 'paint art draw' },
  { id: 'spruce_up', token: ':kb_spruce_up:', fallback: '💅', ru: 'марафет прическа красота', en: 'spruce up beauty' },
  { id: 'moil', token: ':kb_moil:', fallback: '🛠️', ru: 'работаю труд молоток', en: 'moil work hammer' },
  { id: 'lazy', token: ':kb_lazy:', fallback: '😴', ru: 'лень сплю соня', en: 'lazy sleep tired' },
  { id: 'boredom', token: ':kb_boredom:', fallback: '🙄', ru: 'скука скучно зеваю', en: 'boredom bored' },
  { id: 'slow', token: ':kb_slow:', fallback: '🐢', ru: 'медленно тормоз', en: 'slow' },
  { id: 'scratch_one-s_head', token: ':kb_scratch_one-s_head:', fallback: '🤔', ru: 'думаю чешу репу вопрос', en: 'think scratch head hmm' },
  { id: 'unknown', token: ':kb_unknown:', fallback: '🤷', ru: 'не знаю пожимает плечами', en: 'unknown shrug idk' },
  { id: 'secret', token: ':kb_secret:', fallback: '🤫', ru: 'секрет тайна тсс шепот', en: 'secret shush quiet' },
  { id: 'blum2', token: ':kb_blum2:', fallback: '😛', ru: 'язык блум дразнится', en: 'blum tongue' },
  { id: 'beee', token: ':kb_beee:', fallback: '😝', ru: 'бее язык дразнюсь', en: 'beee tongue tease' },
  { id: 'tease', token: ':kb_tease:', fallback: '😜', ru: 'дразнить шутник подмиг', en: 'tease playful' },
  { id: 'prankster2', token: ':kb_prankster2:', fallback: '🤪', ru: 'пранкер шутник весельчак', en: 'prankster joke' },
  { id: 'mocking', token: ':kb_mocking:', fallback: '🙃', ru: 'насмешка передразнивает', en: 'mocking tease' },
  { id: 'sarcastic', token: ':kb_sarcastic:', fallback: '😏', ru: 'сарказм ухмылка', en: 'sarcastic smirk' },
  { id: 'boast', token: ':kb_boast:', fallback: '😌', ru: 'хвастаюсь гордость', en: 'boast proud' },
  { id: 'crazy', token: ':kb_crazy:', fallback: '🤪', ru: 'безумный сумасшедший псих', en: 'crazy mad wild' },
  { id: 'wacko2', token: ':kb_wacko2:', fallback: '🥴', ru: 'странный чудак крыша', en: 'wacko weird' },
  { id: 'fool', token: ':kb_fool:', fallback: '🤡', ru: 'дурак клоун глупый', en: 'fool silly clown' },
  { id: 'shock', token: ':kb_shock:', fallback: '😲', ru: 'шок удивление ого', en: 'shock surprise' },
  { id: 'mega_shock', token: ':kb_mega_shock:', fallback: '😱', ru: 'мега шок в шоке', en: 'mega shock omg' },
  { id: 'scare', token: ':kb_scare:', fallback: '😨', ru: 'испуг страх боюсь', en: 'scare fear' },
  { id: 'help', token: ':kb_help:', fallback: '🆘', ru: 'помогите хелп сос', en: 'help sos' },
  { id: 'stop', token: ':kb_stop:', fallback: '🛑', ru: 'стоп хватит стой', en: 'stop' },
  { id: 'acute', token: ':kb_acute:', fallback: '☝️', ru: 'внимание острый указ', en: 'acute warning' },
  { id: 'sad', token: ':kb_sad:', fallback: '🙁', ru: 'грусть печаль', en: 'sad frown' },
  { id: 'cray', token: ':kb_cray:', fallback: '😢', ru: 'слезы плачу обида', en: 'cry cray tears' },
  { id: 'shout', token: ':kb_shout:', fallback: '📣', ru: 'крик ору рупор', en: 'shout yell' },
  { id: 'ireful1', token: ':kb_ireful1:', fallback: '😠', ru: 'злость сердит зол', en: 'angry ireful mad' },
  { id: 'aggressive', token: ':kb_aggressive:', fallback: '😡', ru: 'агрессия ярость гнев', en: 'aggressive rage fury' },
  { id: 'spiteful', token: ':kb_spiteful:', fallback: '😤', ru: 'злорадство вредный', en: 'spiteful evil' },
  { id: 'punish', token: ':kb_punish:', fallback: '🔨', ru: 'наказать атата бан', en: 'punish bonk' },
  { id: 'bomb', token: ':kb_bomb:', fallback: '💣', ru: 'бомба взрыв бум', en: 'bomb boom explode' },
  { id: 'dash1', token: ':kb_dash1:', fallback: '🤦', ru: 'фейспалм об стену', en: 'dash wall facepalm' },
  { id: 'hunter', token: ':kb_hunter:', fallback: '🏹', ru: 'охотник стреляю прицел', en: 'hunter shoot' },
  { id: 'vampire', token: ':kb_vampire:', fallback: '🧛', ru: 'вампир клыки черт', en: 'vampire devil' },
  { id: 'mamba', token: ':kb_mamba:', fallback: '💃', ru: 'мамба зажигает танцы', en: 'mamba dance' },
  { id: 'vava', token: ':kb_vava:', fallback: '🤪', ru: 'вава угар', en: 'vava' },
  { id: 'feminist', token: ':kb_feminist:', fallback: '👩', ru: 'девушка сила скалка', en: 'feminist woman' },
  { id: 'girl_haha', token: ':kb_girl_haha:', fallback: '😄', ru: 'девушка смех хаха', en: 'girl haha laugh' },
  { id: 'girl_cray2', token: ':kb_girl_cray2:', fallback: '😭', ru: 'девушка плачет слезы', en: 'girl cry sob' },
  { id: 'girl_crazy', token: ':kb_girl_crazy:', fallback: '🤪', ru: 'девушка псих безумная', en: 'girl crazy' },
  { id: 'girl_drink4', token: ':kb_girl_drink4:', fallback: '🥂', ru: 'девушка коктейль вино', en: 'girl drink wine' },
  { id: 'girl_hospital', token: ':kb_girl_hospital:', fallback: '🤕', ru: 'девушка болеет врач', en: 'girl hospital sick' },
  { id: 'girl_impossible', token: ':kb_girl_impossible:', fallback: '🤦‍♀️', ru: 'девушка невозможно кошмар', en: 'girl impossible' },
  { id: 'girl_sigh', token: ':kb_girl_sigh:', fallback: '😮‍💨', ru: 'девушка вздох', en: 'girl sigh' },
];

// Map older v1 vector token names cleanly to their matching HD animated Kolobanga GIFs
const LEGACY_ALIAS: Record<string, string> = {
  grin: 'biggrin',
  happy: 'i-m_so_happy',
  laugh: 'lol',
  love: 'give_heart2',
  kiss: 'kiss2',
  kiss_heart: 'air_kiss',
  shy: 'pleasantry',
  cool: 'dirol',
  party: 'party2',
  star: 'yahoo',
  tongue: 'blum2',
  wink_tongue: 'tease',
  hug: 'friends',
  think: 'scratch_one-s_head',
  neutral: 'unknown',
  roll: 'boredom',
  smirk: 'sarcastic',
  surprise: 'mega_shock',
  fear: 'scare',
  cry: 'cray',
  sob: 'girl_cray2',
  angry: 'ireful1',
  rage: 'aggressive',
  devil: 'vampire',
  sick: 'bad',
  sleep: 'lazy',
  nerd: 'focus',
  mind_blown: 'bomb',
  money: 'new_russian',
  zip: 'secret',
  shush: 'secret',
  thumbs_up: 'good',
  thumbs_down: 'bad',
  clap: 'clapping',
};

const BY_ID = new Map<string, KolobangaDef>(KOLOBANGA_LIST.map((k) => [k.id, k]));

export function resolveKolobangaId(rawId: string): KolobangaDef | undefined {
  const mapped = LEGACY_ALIAS[rawId] || rawId;
  return BY_ID.get(mapped);
}

const TOKEN_REGEX = /(:kb_[a-z0-9_-]+:)/g;

function extractRawId(token: string): string {
  return token.slice(4, -1);
}

export function formatKolobangaPreview(text: string): string {
  if (!text || !text.includes(':kb_')) return text;
  return text.replace(TOKEN_REGEX, (match) => {
    const def = resolveKolobangaId(extractRawId(match));
    return def ? def.fallback : match;
  });
}

export function checkKolobangaOnly(text: string): { isOnly: boolean; defs: KolobangaDef[] } {
  const trimmed = text.trim();
  if (!trimmed || !trimmed.includes(':kb_')) return { isOnly: false, defs: [] };
  const parts = trimmed.split(TOKEN_REGEX).filter((p) => p.trim().length > 0);
  if (parts.length === 0 || parts.length > 3) return { isOnly: false, defs: [] };
  const defs: KolobangaDef[] = [];
  for (const p of parts) {
    if (!p.startsWith(':kb_') || !p.endsWith(':')) return { isOnly: false, defs: [] };
    const def = resolveKolobangaId(extractRawId(p));
    if (!def) return { isOnly: false, defs: [] };
    defs.push(def);
  }
  return { isOnly: true, defs };
}

// ---------- Shared Theme Skin Watcher (1 observer for whole app) ----------
type Skin = 'light' | 'dark';
const skinListeners = new Set<(s: Skin) => void>();
let observerStarted = false;

function readCurrentSkin(): Skin {
  if (typeof document === 'undefined') return 'light';
  const theme = document.documentElement.getAttribute('data-theme');
  return !theme || theme === 'light' || theme === 'capuccino' ? 'light' : 'dark';
}

function ensureObserver(): void {
  if (observerStarted || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  observerStarted = true;
  const obs = new MutationObserver(() => {
    const next = readCurrentSkin();
    skinListeners.forEach((cb) => cb(next));
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

export function useKolobangaSkin(): Skin {
  const [skin, setSkin] = useState<Skin>(() => readCurrentSkin());
  useEffect(() => {
    ensureObserver();
    const cb = (s: Skin) => setSkin(s);
    skinListeners.add(cb);
    setSkin(readCurrentSkin());
    return () => {
      skinListeners.delete(cb);
    };
  }, []);
  return skin;
}

export const KolobangaIcon: React.FC<{ id: string; size?: number; className?: string }> = ({
  id,
  size = 32,
  className = '',
}) => {
  const skin = useKolobangaSkin();
  const def = resolveKolobangaId(id);
  const safeId = def ? def.id : 'smile';
  const alt = def ? def.ru.split(' ')[0] : safeId;
  const src = `/kolobanga/${skin}/${safeId}.gif`;

  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      style={{ width: size, height: size, objectFit: 'contain' }}
      className={`select-none ${className}`}
    />
  );
};

export const MessageText: React.FC<{ text: string; className?: string }> = ({ text, className = '' }) => {
  if (!text.includes(':kb_')) {
    return <span className={className}>{text}</span>;
  }

  const jumbo = checkKolobangaOnly(text);
  if (jumbo.isOnly) {
    const size = jumbo.defs.length === 1 ? 64 : jumbo.defs.length === 2 ? 52 : 44;
    return (
      <span className="inline-flex flex-wrap items-center gap-1.5 py-0.5">
        {jumbo.defs.map((def, i) => (
          <KolobangaIcon key={`${def.id}-${i}`} id={def.id} size={size} className="kb-jumbo" />
        ))}
      </span>
    );
  }

  const parts = text.split(TOKEN_REGEX);
  return (
    <span className={className}>
      {parts.map((part, i) => {
        if (part.startsWith(':kb_') && part.endsWith(':')) {
          const def = resolveKolobangaId(extractRawId(part));
          if (def) {
            return <KolobangaIcon key={`${def.id}-${i}`} id={def.id} size={28} className="kb-inline" />;
          }
        }
        return <React.Fragment key={i}>{part}</React.Fragment>;
      })}
    </span>
  );
};
