import { cardFace, cardName, el, post, watchGame } from './common.js';

const STORAGE_KEY = 'white-elephant-player';
const $ = (id) => document.getElementById(id);

let myId = localStorage.getItem(STORAGE_KEY);
let shownCard = null;
let state = null;

$('join').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('join').querySelector('button');
  button.disabled = true;
  $('error').textContent = '';
  try {
    const { id } = await post('/api/join', { name: $('name').value });
    myId = id;
    localStorage.setItem(STORAGE_KEY, id);
    $('name').value = '';
    document.activeElement?.blur();
    window.scrollTo(0, 0);
    render();
  } catch (error) {
    $('error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function render() {
  if (!state) return;
  const { players, currentId, phase } = state;
  const index = players.findIndex((p) => p.id === myId);
  const me = players[index];

  $('join').hidden = Boolean(me);
  $('mine').hidden = !me;
  $('order-section').hidden = !me;
  if (!me) {
    shownCard = null;
    return;
  }

  if (shownCard !== me.card.position) {
    shownCard = me.card.position;
    $('my-card').replaceChildren(cardFace(me.card, 'large'));
  }

  const place = `${me.name}, you're number ${index + 1} of ${players.length} with the ${cardName(me.card)}.`;
  const myTurn = currentId === myId;
  document.body.classList.toggle('my-turn', myTurn);
  $('status').textContent = statusText({ index, me, myTurn });
  $('detail').textContent = phase === 'finished' ? 'Everyone has had a turn.' : place;

  $('order').replaceChildren(
    ...players.map((player) => {
      const isCurrent = player.id === currentId;
      const row = el(
        'li',
        { className: [player.done && 'done', isCurrent && 'current', player === me && 'me'].filter(Boolean).join(' ') },
        cardFace(player.card, 'small'),
        el('span', { className: 'name' }, player.name),
      );
      const tag = [player === me && 'You', isCurrent && 'Up now', player.done && 'Done'].filter(Boolean).join(' · ');
      if (tag) row.append(el('span', { className: 'tag' }, tag));
      return row;
    }),
  );
}

function statusText({ index, me, myTurn }) {
  if (myTurn) return "It's your turn!";
  if (me.done) return "You've had your turn";
  const ahead = state.players.slice(0, index).filter((p) => !p.done).length;
  if (state.phase === 'lobby') return ahead === 0 ? 'You go first' : "You're in!";
  if (ahead === 1) return "You're up next";
  return `${ahead} people before you`;
}

watchGame((next) => {
  state = next;
  render();
});
