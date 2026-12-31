const SUITS = {
  clubs: { symbol: '♣', red: false },
  diamonds: { symbol: '♦', red: true },
  hearts: { symbol: '♥', red: true },
  spades: { symbol: '♠', red: false },
};
const RANK_NAMES = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

const STEAL_MARK = '🔥'; // before a gift, once per time it was stolen
const THIEF_MARK = '🥷'; // after a name, with how many gifts they've stolen
const VICTIM_MARK = '😭'; // and how many were stolen from them. Both wait until the game is over.
const times = (count) => ['once', 'twice'][count - 1] ?? `${count} times`;
const rulesText = ({ maxSteals }) => [
  'On your turn, open a new gift or steal one from someone else.',
  "If your gift is stolen, you go next, but you can't steal it straight back.",
  `A gift can only be stolen ${times(maxSteals)}. Each ${STEAL_MARK} marks a steal.`,
  'After the last turn, the first player can steal or keep. Anyone robbed then chooses too, until someone keeps.',
];

/** The game this page belongs to, from its address: /g/K7QM/... */
export const gameCode = location.pathname.match(/\/g\/(\w+)\//)?.[1].toUpperCase();

/** Where this browser keeps its 'player' id or 'host' key. Each game has its own. */
export const storageKey = (kind, code = gameCode) => `white-elephant-${kind}:${code}`;

/** el('p', { className: 'x' }, 'text', child) builds a DOM node; text is never parsed as HTML. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** "🔥 Coffee Mug (Jared 🥷 2 😭 1)": stolen once, held by someone who stole twice and was robbed once. */
export function giftLabel({ name, holder, holderSteals = 0, holderRobbed = 0, steals }) {
  const label = el('span', { className: 'gift' });
  if (steals) {
    const marks = el('span', { className: 'steals' }, STEAL_MARK.repeat(steals));
    marks.setAttribute('role', 'img');
    marks.setAttribute('aria-label', `Stolen ${times(steals)}:`);
    label.append(marks);
  }
  label.append(el('strong', {}, name), ` (${holder}`);
  for (const [mark, count, meaning] of [[THIEF_MARK, holderSteals, 'stole'], [VICTIM_MARK, holderRobbed, 'was robbed']]) {
    if (!count) continue;
    const badge = el('span', { className: 'count' }, `${mark}\u00A0${count}`);
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', `${meaning} ${times(count)}`);
    label.append(' ', badge);
  }
  label.append(')');
  return label;
}

export function giftItems(gifts) {
  return gifts.map((gift) => el('li', { className: gift.locked ? 'locked' : '' }, giftLabel(gift)));
}

export function cardName({ rank, suit, deck }) {
  const name = `${RANK_NAMES[rank] ?? rank} of ${suit}`;
  return deck > 1 ? `${name}, deck ${deck}` : name;
}

export function cardFace(card, size = '') {
  const { symbol, red } = SUITS[card.suit];
  const face = el(
    'span',
    { className: `card ${size} ${red ? 'red' : ''}` },
    el('span', { className: 'card-rank' }, card.rank),
    // U+FE0E keeps phones from swapping the suit for an emoji.
    el('span', { className: 'card-suit' }, `${symbol}\uFE0E`),
  );
  if (card.deck > 1) face.append(el('span', { className: 'card-deck' }, `deck ${card.deck}`));
  face.setAttribute('role', 'img');
  face.setAttribute('aria-label', cardName(card));
  return face;
}

let ticking;
/** Counts down in minutes and seconds. `left` is in milliseconds; null stops it. */
export function countDown(node, left) {
  clearInterval(ticking);
  if (left === null) return;
  const end = Date.now() + left;
  const tick = () => {
    const seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    node.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  tick();
  ticking = setInterval(tick, 250);
}

// Paths are relative ("api/join"), so the app also works under a sub-path.
export function post(path, body = {}, headers = {}) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

export async function request(path, options) {
  let response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("Can't reach the game. Check that you're on the party's Wi-Fi.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'Something went wrong. Try again.');
  return result;
}

function statItem(mark, label, value) {
  const icon = el('span', { className: 'count' }, mark);
  icon.setAttribute('aria-hidden', 'true');
  return el('li', {}, icon, ' ', el('strong', {}, `${label}:`), ` ${value}`);
}

function statItems({ players, stealers, victims, duration }) {
  const top = (mark, label, { count, names }) =>
    statItem(mark, names.length > 1 ? `${label}s` : label, `${listed(names)} (${count}${names.length > 1 ? ' each' : ''})`);
  return [
    statItem('👥', 'Players', players),
    ...(stealers ? [top(THIEF_MARK, 'Top stealer', stealers)] : []),
    ...(victims ? [top(VICTIM_MARK, 'Top victim', victims)] : []),
    ...(duration === null ? [] : [statItem('⏱️', 'Game time', lasted(duration))]),
  ];
}

/** "Ana, Ben and Cy" */
const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/** "1 hr 52 min" */
function lasted(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return [hours && `${hours} hr`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');
}

/** Each game has its own rules, so they arrive with its state. Once it's over, its stats replace them. */
export function showRules({ rules, stats }) {
  const items = () => (stats ? statItems(stats) : rulesText(rules).map((rule) => el('li', {}, rule)));
  for (const section of document.querySelectorAll('.rules')) {
    section.classList.toggle('stats', Boolean(stats));
    section.replaceChildren(el('h2', {}, stats ? 'The stats' : 'The rules'), el('ul', {}, ...items()));
  }
}

/**
 * Calls onState with every update, reconnecting after sleep or lost Wi-Fi.
 * playerId() says whose private card to include. Returns a function that
 * reconnects, for when that changes.
 */
export function watchGame(onState, playerId = () => null) {
  const offline = document.querySelector('#offline');
  let source;
  const connect = () => {
    source?.close();
    source = new EventSource(`api/events?player=${encodeURIComponent(playerId() ?? '')}`);
    source.onmessage = ({ data }) => {
      offline.hidden = true;
      onState(JSON.parse(data));
    };
    source.onerror = () => {
      offline.hidden = false;
    };
  };
  connect();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') connect();
  });
  // Browsers give up for good after some failures; start over when that happens.
  setInterval(() => {
    if (source.readyState === EventSource.CLOSED) connect();
  }, 3000);
  return connect;
}
