import { cardFace, el, giftItems, post, watchGame } from './common.js';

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

function render({ players, gifts, current, robbed, next, final, finalNext, phase, joinUrl }) {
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
  if (finalNext) $('now-next').textContent = `Next up: ${finalNext}, for the final steal!`;
  if (final) {
    $('now-title').textContent = `${current.name} has the final steal`;
    $('now-detail').textContent = 'They can swap gifts with someone, or keep their own.';
  } else if (phase === 'playing') {
    $('now-title').textContent = `${current.name} is up`;
    if (robbed) $('now-detail').textContent = `${robbed.by} stole their ${robbed.gift}`;
    else $('now-detail').textContent = waiting ? `${waiting} still to go` : 'Last player';
  } else if (phase === 'finished') {
    $('now-title').textContent = "That's everyone!";
    $('now-detail').textContent = 'Everyone has had a turn.';
  } else {
    $('now-title').textContent = players.length ? `${players.length} in the game` : 'Waiting for guests';
    $('now-detail').textContent = players.length ? '' : 'Names appear here as people join.';
  }

  // Players until the game starts, then the gifts and who has them.
  $('list').replaceChildren(
    ...(phase === 'lobby' ? players.map(({ name }) => el('li', {}, name)) : giftItems(gifts)),
  );
  if (phase !== 'lobby' && !gifts.length) $('list').append(el('li', {}, 'No gifts opened yet.'));
  fitList();
}

// Nobody can scroll a TV, so use the largest text that shows the whole list.
// Column widths are in ems, so smaller text also makes room for more columns.
const LARGEST = 34;
const SMALLEST = 10;
const pageScrolls = window.matchMedia('(max-width: 800px)');
function fitList() {
  const list = $('list');
  if (pageScrolls.matches) {
    list.style.fontSize = '';
    return;
  }
  for (let size = LARGEST; size >= SMALLEST; size -= 1) {
    list.style.fontSize = `${size}px`;
    if (list.scrollHeight <= list.clientHeight) return;
  }
}
new ResizeObserver(fitList).observe($('list'));

watchGame(render);
