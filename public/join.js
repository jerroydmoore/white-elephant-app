import { cardFace, cardName, giftItems, post, watchGame } from './common.js';
import { renderHost } from './host.js';
import { renderTurn } from './turn.js';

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
  const { current, phase, me, robbed, gifts, final } = state;

  $('gifts-section').hidden = !gifts.length;
  $('gifts').replaceChildren(...giftItems(gifts));

  $('join').hidden = Boolean(me);
  $('mine').hidden = !me;
  const myTurn = Boolean(me) && current?.name === me.name;
  document.body.classList.toggle('my-turn', myTurn);
  $('my-turn').hidden = !myTurn;
  $('rules').hidden = myTurn;
  $('robbed').textContent = robbed ? `${robbed.by} stole your ${robbed.gift}, so you go again. You can't steal it straight back.` : '';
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
  $('status').textContent = statusText(me, myTurn, final);
  $('detail').textContent = me.gift
    ? `Your gift: ${me.gift}`
    : `${me.name}, you have the ${cardName(me.card)}.`;
  $('note').textContent = me.done
    ? 'You went first, so you get a final steal at the end.'
    : "This can go up if more people join. Your card won't change.";
  $('note').hidden = myTurn || phase === 'finished' || (me.done && !me.finalSteal);

  if (current) {
    $('now-card').replaceChildren(cardFace(current.card, 'medium'));
    $('now-title').textContent = final ? `${current.name} has the final steal` : `${current.name} is up now`;
  }
}

function statusText({ ahead, done }, myTurn, final) {
  if (myTurn && final) return 'You get the final steal!';
  if (myTurn) return "It's your turn!";
  if (done) return "You've had your turn";
  if (ahead === 0) return 'You go first';
  return ahead === 1 ? '1 person ahead of you' : `${ahead} people ahead of you`;
}

const reconnect = watchGame(
  (next) => {
    state = next;
    render();
    renderTurn(state);
    renderHost(state);
  },
  () => myId,
);
