import { cardFace, cardName, countDown, giftItems, post, storageKey, watchGame } from './common.js';
import { renderHost } from './host.js';
import { renderTurn } from './turn.js';

const STORAGE_KEY = storageKey('player');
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
    const { id } = await post('api/join', { name: $('name').value });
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
  const { current, phase, me, robbed, gifts, final, canJoin, breakLeft } = state;
  const onBreak = breakLeft !== null;

  $('gifts-section').hidden = !gifts.length;
  $('gifts').replaceChildren(...giftItems(gifts));

  $('story').hidden = phase !== 'finished';
  $('join').hidden = Boolean(me) || !canJoin;
  $('closed').hidden = Boolean(me) || canJoin;
  $('closed-text').textContent =
    phase === 'finished' ? 'This game is over.' : 'The final steals have started, so nobody else can join.';
  $('mine').hidden = !me;
  const next = Boolean(me) && current?.name === me.name;
  const myTurn = next && !onBreak;
  $('break').hidden = !onBreak;
  $('break-next').textContent = onBreak && !next ? `${current.name} is up after the break.` : '';
  countDown($('break-timer'), breakLeft);
  document.body.classList.toggle('my-turn', myTurn);
  $('my-turn').hidden = !myTurn;
  $('rules').hidden = myTurn;
  $('robbed').textContent = robbed ? robbedText(state) : '';
  // On your own turn, the big card at the top already is the current card.
  $('now').hidden = !me || !current || myTurn || onBreak;
  if (!me) {
    shownCard = null;
    return;
  }

  if (shownCard !== me.card.position) {
    shownCard = me.card.position;
    $('my-card').replaceChildren(cardFace(me.card, 'large'));
  }
  $('status').textContent = next && onBreak ? "You're up after the break" : statusText(state, myTurn);
  $('detail').textContent = me.gift
    ? `Your gift: ${me.gift}`
    : `${me.name}, you have the ${cardName(me.card)}.`;
  $('note').textContent = me.done
    ? 'You went first, so you get a final steal at the end.'
    : "This can go up if more people join. Your card won't change.";
  $('note').hidden = next || phase === 'finished' || (me.done && !me.finalSteal);

  if (current) {
    $('now-card').replaceChildren(cardFace(current.card, 'medium'));
    $('now-title').textContent = final ? `${current.name} can steal or keep` : `${current.name} is up now`;
  }
}

function robbedText({ robbed, final, me }) {
  if (final) return `${robbed.by} stole your ${robbed.gift} and left you the ${me?.gift}. Steal another gift, or keep it to end the game.`;
  return `${robbed.by} stole your ${robbed.gift}, so you go again. You can't steal it straight back.`;
}

function statusText({ me: { ahead, done }, final, robbed, phase }, myTurn) {
  if (phase === 'finished') return 'The game is over';
  if (myTurn && final) return robbed ? "You've been robbed!" : 'You get a final steal!';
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
