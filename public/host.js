import { cardFace, cardName, el, post, watchGame } from './common.js';

const STORAGE_KEY = 'white-elephant-host';
const $ = (id) => document.getElementById(id);

// The key arrives in the link; move it out of the address bar, since this screen gets shared.
if (location.hash.length > 1) {
  localStorage.setItem(STORAGE_KEY, location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
}

let state = null;
let busy = false;
let lastCurrent = null;

async function send(path, body) {
  if (busy) return false;
  busy = true;
  $('error').textContent = '';
  try {
    await post(path, body, { 'X-Host-Key': localStorage.getItem(STORAGE_KEY) ?? '' });
    return true;
  } catch (error) {
    $('error').textContent = error.message;
    return false;
  } finally {
    busy = false;
  }
}

function confirmFirst({ title, detail, yes }) {
  const dialog = $('confirm');
  $('confirm-title').textContent = title;
  $('confirm-detail').textContent = detail;
  $('confirm-yes').textContent = yes;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

$('advance').addEventListener('click', () => send(state.phase === 'lobby' ? '/api/host/start' : '/api/host/next'));
$('back').addEventListener('click', () => send('/api/host/back'));
$('reset').addEventListener('click', async () => {
  const yes = await confirmFirst({
    title: 'Start a new game?',
    detail: 'This clears everyone and their cards. People will need to join again.',
    yes: 'Clear and start over',
  });
  if (yes) send('/api/host/reset');
});
$('add').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (await send('/api/join', { name: $('add-name').value })) $('add-name').value = '';
});

async function remove(player) {
  const yes = await confirmFirst({
    title: `Remove ${player.name}?`,
    detail: `They lose the ${cardName(player.card)} and their place in line.`,
    yes: 'Remove',
  });
  if (yes) send('/api/host/remove', { id: player.id });
}

function render() {
  const { players, currentId, phase, joinUrl } = state;
  const currentIndex = players.findIndex((p) => p.id === currentId);
  const current = players[currentIndex];
  const upNext = players[currentIndex + 1];

  if ($('qr').dataset.url !== joinUrl) {
    $('qr').dataset.url = joinUrl;
    $('qr').src = `/qr.svg?for=${encodeURIComponent(joinUrl)}`;
    $('join-url').textContent = joinUrl.replace(/^https?:\/\//, '');
  }
  $('qr-title').textContent = phase === 'lobby' ? 'Scan to draw your card' : 'Just arrived? Scan to join';
  $('qr-note').textContent =
    phase === 'lobby'
      ? 'Your card is your place in line. Aces go first, kings go last.'
      : "It's not too late. You'll get a card that's still to come.";

  $('now-card').replaceChildren(...(current ? [cardFace(current.card, 'medium')] : []));
  if (phase === 'playing') {
    $('now-title').textContent = `${current.name} is up`;
    $('now-detail').textContent = upNext ? `Next: ${upNext.name}` : 'Last turn';
  } else if (phase === 'finished') {
    $('now-title').textContent = "That's everyone!";
    $('now-detail').textContent = 'Every card has been played.';
  } else {
    $('now-title').textContent = players.length ? `${players.length} in the game` : 'Waiting for guests';
    $('now-detail').textContent = players.length
      ? `${players[0].name} goes first`
      : 'Cards appear here in order as people join.';
  }

  $('order').replaceChildren(
    ...players.map((player) => {
      const button = el('button', { type: 'button', className: 'remove', title: `Remove ${player.name}` }, '×');
      button.setAttribute('aria-label', `Remove ${player.name}`);
      button.addEventListener('click', () => remove(player));
      const item = el(
        'li',
        { className: player.id === currentId ? 'current' : player.done ? 'done' : '' },
        cardFace(player.card, 'medium'),
        el('span', { className: 'name' }, player.name),
        button,
      );
      if (player.id === currentId) item.setAttribute('aria-current', 'step');
      return item;
    }),
  );
  if (currentId !== lastCurrent) {
    lastCurrent = currentId;
    $('order').querySelector('.current')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  $('advance').textContent = phase === 'lobby' ? 'Start the game' : upNext ? 'Next turn' : 'Finish';
  $('advance').hidden = phase === 'finished';
  $('advance').disabled = !players.length;
  $('back').hidden = phase === 'lobby';
  $('reset').hidden = !players.length && phase === 'lobby';
}

watchGame((next) => {
  state = next;
  render();
});
