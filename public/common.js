const SUITS = {
  clubs: { symbol: '♣', red: false },
  diamonds: { symbol: '♦', red: true },
  hearts: { symbol: '♥', red: true },
  spades: { symbol: '♠', red: false },
};
const RANK_NAMES = { A: 'Ace', J: 'Jack', Q: 'Queen', K: 'King' };

const RULES = [
  'On your turn, open a new gift or steal one from someone else.',
  'A gift can only be stolen twice. After that, it stays put.',
];

/** el('p', { className: 'x' }, 'text', child) builds a DOM node; text is never parsed as HTML. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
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

export async function post(path, body = {}, headers = {}) {
  let response;
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the game. Check that you're on the party's Wi-Fi.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error ?? 'Something went wrong. Try again.');
  return result;
}

for (const section of document.querySelectorAll('.rules')) {
  section.append(el('h2', {}, 'The rules'), el('ul', {}, ...RULES.map((rule) => el('li', {}, rule))));
}

/** The list of names, in no meaningful order. extras(player) can add nodes to a row. */
export function playerList(players, extras = () => []) {
  return players.map((player) => {
    const item = el(
      'li',
      { className: player.current ? 'current' : player.done ? 'done' : '' },
      el('span', { className: 'name' }, player.name),
      ...extras(player),
    );
    if (player.current) item.setAttribute('aria-current', 'true');
    return item;
  });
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
    source = new EventSource(`/api/events?player=${encodeURIComponent(playerId() ?? '')}`);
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
