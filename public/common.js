const SUITS = {
  clubs: { symbol: '♣', red: false },
  diamonds: { symbol: '♦', red: true },
  hearts: { symbol: '♥', red: true },
  spades: { symbol: '♠', red: false },
};
const RANK_NAMES = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

const STEAL_MARK = '🔥'; // before a gift, once per time it was stolen
const THIEF_MARK = '🥷'; // after a name, with how many gifts they've stolen
const times = (count) => ['once', 'twice'][count - 1] ?? `${count} times`;
const rulesText = ({ maxSteals, breakAfter, breakMinutes }) => [
  'On your turn, open a new gift or steal one from someone else.',
  "If your gift is stolen, you go next, but you can't steal it straight back.",
  `A gift can only be stolen ${times(maxSteals)}. Each ${STEAL_MARK} marks a steal. ${THIEF_MARK} counts a player's steals.`,
  'After the last turn, the first player can steal or keep. Anyone robbed then chooses too, until someone keeps.',
  ...(breakAfter ? [`${breakMinutes}-minute break after turn ${breakAfter}.`] : []),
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

/** "🔥 Coffee Mug (Jared 🥷2)": stolen once, now held by someone who has stolen twice. */
export function giftLabel({ name, holder, holderSteals, steals }) {
  const label = el('span', { className: 'gift' });
  if (steals) {
    const marks = el('span', { className: 'steals' }, STEAL_MARK.repeat(steals));
    marks.setAttribute('role', 'img');
    marks.setAttribute('aria-label', `Stolen ${times(steals)}:`);
    label.append(marks);
  }
  label.append(el('strong', {}, name), ` (${holder}`);
  if (holderSteals) {
    const count = el('span', { className: 'thefts' }, `${THIEF_MARK}\u00A0${holderSteals}`);
    count.setAttribute('role', 'img');
    count.setAttribute('aria-label', holderSteals === 1 ? '1 steal' : `${holderSteals} steals`);
    label.append(' ', count);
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

function ruleItem(rule) {
  const [before, after] = rule.split(THIEF_MARK);
  if (after === undefined) return el('li', {}, rule);
  return el('li', {}, before, el('span', { className: 'thefts' }, THIEF_MARK), after);
}
/** Each game has its own rules, so they arrive with its state. */
export function showRules(rules) {
  for (const section of document.querySelectorAll('.rules')) {
    section.replaceChildren(el('h2', {}, 'The rules'), el('ul', {}, ...rulesText(rules).map(ruleItem)));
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
