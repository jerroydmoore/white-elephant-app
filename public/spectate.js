import { cardFace, el, post, watchGame } from './common.js';

const $ = (id) => document.getElementById(id);

$('add').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('add').querySelector('button');
  button.disabled = true;
  $('error').textContent = '';
  try {
    await post('/api/join', { name: $('add-name').value });
    $('add-name').value = '';
  } catch (error) {
    $('error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

function render({ players, current, next, phase, joinUrl }) {
  const waiting = players.filter((p) => !p.done && !p.current).length;

  if ($('qr').dataset.url !== joinUrl) {
    $('qr').dataset.url = joinUrl;
    $('qr').src = `/qr.svg?for=${encodeURIComponent(joinUrl)}`;
    $('join-url').href = joinUrl;
    $('join-url').textContent = joinUrl.replace(/^https?:\/\//, '');
  }
  $('qr-title').textContent = phase === 'lobby' ? 'Scan to draw your card' : 'Just arrived? Scan to join';
  $('qr-note').textContent =
    phase === 'lobby' ? '' : "It's not too late. You'll get a card that's still to come.";

  $('now-card').replaceChildren(...(current ? [cardFace(current.card, 'medium')] : []));
  $('now-next').textContent = next ? `Next up: ${next}. Get ready!` : '';
  if (phase === 'playing') {
    $('now-title').textContent = `${current.name} is up`;
    $('now-detail').textContent = waiting ? `${waiting} still to go` : 'Last turn';
  } else if (phase === 'finished') {
    $('now-title').textContent = "That's everyone!";
    $('now-detail').textContent = 'Every card has been played.';
  } else {
    $('now-title').textContent = players.length ? `${players.length} in the game` : 'Waiting for guests';
    $('now-detail').textContent = players.length ? '' : 'Names appear here as people join.';
  }

  $('players').replaceChildren(
    ...players.map((player) => {
      const item = el('li', { className: player.current ? 'current' : player.done ? 'done' : '' }, player.name);
      if (player.current) item.setAttribute('aria-current', 'true');
      return item;
    }),
  );
}

watchGame(render);
