import { cardFace, cardName, el, playerList, post, watchGame } from './common.js';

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
    reconnect();
  } catch (error) {
    $('error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function render() {
  const { players, current, phase, me } = state;

  $('join').hidden = Boolean(me);
  $('mine').hidden = !me;
  $('players-section').hidden = !me;
  const myTurn = Boolean(me) && current?.name === me.name;
  document.body.classList.toggle('my-turn', myTurn);
  // On your own turn, the big card at the top already is the current card.
  $('now').hidden = !me || !current || myTurn;
  if (!me) {
    shownCard = null;
    return;
  }

  if (shownCard !== me.card.position) {
    shownCard = me.card.position;
    $('my-card').replaceChildren(cardFace(me.card, 'large'));
  }
  $('status').textContent = statusText(me, myTurn);
  $('detail').textContent =
    phase === 'finished' ? 'Everyone has had a turn.' : `${me.name}, you have the ${cardName(me.card)}.`;
  $('note').hidden = me.done || myTurn;

  if (current) {
    $('now-card').replaceChildren(cardFace(current.card, 'medium'));
    $('now-title').textContent = `${current.name} is up now`;
  }
  $('players').replaceChildren(
    ...playerList(players, (player) => {
      const tag = [player.name === me.name && 'You', player.current && 'Up now', player.done && 'Done']
        .filter(Boolean)
        .join(' · ');
      return tag ? [el('span', { className: 'tag' }, tag)] : [];
    }),
  );
}

function statusText({ ahead, done }, myTurn) {
  if (myTurn) return "It's your turn!";
  if (done) return "You've had your turn";
  if (ahead === 0) return 'You go first';
  return ahead === 1 ? '1 person ahead of you' : `${ahead} people ahead of you`;
}

const reconnect = watchGame(
  (next) => {
    state = next;
    render();
  },
  () => myId,
);
