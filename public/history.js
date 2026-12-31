import { el, giftItems, request, watchGame } from './common.js';

const $ = (id) => document.getElementById(id);

const bold = (text) => el('strong', {}, text ?? 'their gift');
const SENTENCES = {
  join: ({ player }) => [`${player} joined`],
  start: () => ['The game started'],
  open: ({ player, gift }) => [`${player} opened `, bold(gift)],
  steal: ({ player, from, gift, swap }) => [
    `${player} stole `, bold(gift), ` from ${from}`, ...(swap ? [', who got ', bold(swap)] : []),
  ],
  keep: ({ player, gift }) => [`${player} kept `, bold(gift)],
  remove: ({ player, gift }) => [`${player} was removed`, ...(gift ? [', along with ', bold(gift)] : [])],
};

function eventItem(event) {
  const item = el('li', {}, el('span', {}, ...SENTENCES[event.type](event)));
  if (event.at) {
    const time = new Date(event.at);
    item.prepend(el('time', { dateTime: time.toISOString() }, time.toLocaleTimeString(undefined, { timeStyle: 'short' })));
  }
  return item;
}

async function render({ gifts, phase }) {
  const { name, createdAt, finishedAt, imported, events } = await request('api/history');
  $('title').textContent = name;
  document.title = `${name}: history`;
  const date = !imported && (finishedAt ?? createdAt);
  $('when').textContent = [
    date && new Date(date).toLocaleDateString(undefined, { dateStyle: 'long' }),
    phase === 'finished' ? '' : phase === 'lobby' ? 'Not started yet' : 'Still being played',
  ].filter(Boolean).join('. ');

  $('gifts-section').hidden = !gifts.length;
  $('gifts-title').textContent = phase === 'finished' ? 'Who got what' : 'Gifts so far';
  // Once it's over, it no longer matters which gifts couldn't be stolen.
  const list = phase === 'finished' ? gifts.map((gift) => ({ ...gift, locked: false })) : gifts;
  $('gifts').replaceChildren(...giftItems(list));

  const partial = events.some(({ type }) => type === 'gap');
  $('gap').hidden = !partial && !imported;
  $('gap').textContent = partial
    ? "The earliest moves weren't saved, so this starts partway through."
    : "Times weren't recorded for this game.";
  const told = events.filter(({ type }) => SENTENCES[type]);
  $('events').replaceChildren(...told.map(eventItem));
  if (!told.length) $('events').append(el('li', {}, 'Nothing yet.'));
}

watchGame((state) => render(state).catch(() => { $('offline').hidden = false; }));
