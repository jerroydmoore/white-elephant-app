import { el, post, request } from './common.js';

const STORAGE_KEY = 'white-elephant-admin';
const PHASES = { lobby: 'Not started', playing: 'In progress', finished: 'Finished' };
const $ = (id) => document.getElementById(id);
let chosen = null; // the game a dialog is about

// The key arrives in the link; move it out of the address bar so it isn't shared by accident.
function takeKey() {
  if (location.hash.length > 1) {
    localStorage.setItem(STORAGE_KEY, location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
  }
  refresh();
}
const headers = () => ({ 'X-Admin-Key': localStorage.getItem(STORAGE_KEY) ?? '' });
const send = (action, body) => post(`api/admin/${action}`, body, headers());

async function refresh() {
  const hasKey = Boolean(localStorage.getItem(STORAGE_KEY));
  $('locked').hidden = hasKey;
  $('manage').hidden = !hasKey;
  if (!hasKey) return;
  try {
    const { games } = await request('api/admin/games', { headers: headers() });
    $('games').replaceChildren(...games.map(gameItem));
    $('error').textContent = '';
  } catch (error) {
    $('error').textContent = error.message;
  }
}

function gameItem(game) {
  const { code, name, hostKey, createdAt, phase, players, maxPlayers } = game;
  const link = (text, href) => el('a', { className: 'button', href }, text);
  const button = (text, kind) => {
    const node = el('button', { type: 'button' }, text);
    node.setAttribute('aria-label', `${text} ${name}`);
    node.addEventListener('click', () => openDialog(kind, game));
    return node;
  };
  const facts = [
    code,
    PHASES[phase],
    maxPlayers ? `${players} of ${maxPlayers} players` : players === 1 ? '1 player' : `${players} players`,
    createdAt && new Date(createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' }),
  ];
  return el(
    'li',
    {},
    el('h2', {}, name),
    el('p', {}, facts.filter(Boolean).join(', ')),
    el(
      'div',
      {},
      link('Host', `g/${code}/#${hostKey}`),
      link('Big screen', `g/${code}/spectate`),
      link('History', `g/${code}/history`),
      button('Rename', 'rename'),
      button('Delete', 'delete'),
    ),
  );
}

function openDialog(kind, game) {
  chosen = game;
  $('rename-name').value = game.name;
  $('delete-title').textContent = `Delete ${game.name}?`;
  $(`${kind}-error`).textContent = '';
  $(`${kind}-dialog`).showModal();
}

for (const kind of ['rename', 'delete']) {
  $(`${kind}-cancel`).addEventListener('click', () => $(`${kind}-dialog`).close());
  $(`${kind}-form`).addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await send(kind, { code: chosen.code, name: $('rename-name').value });
      $(`${kind}-dialog`).close();
      refresh();
    } catch (error) {
      $(`${kind}-error`).textContent = error.message;
    }
  });
}

// Turned off, the fields for breaks can't be filled in and don't have to be valid.
const showBreak = () => {
  $('break-options').hidden = $('break-options').disabled = !$('has-break').checked;
};
$('has-break').addEventListener('change', showBreak);
showBreak();

function chosenRules() {
  const hasBreak = $('has-break').checked;
  return {
    maxSteals: Number($('max-steals').value),
    maxPlayers: $('max-players').value ? Number($('max-players').value) : null,
    breakAfter: hasBreak ? Number($('break-after').value) : null,
    ...(hasBreak && { breakMinutes: Number($('break-minutes').value) }),
  };
}

$('create').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('create').querySelector('button');
  button.disabled = true;
  try {
    await send('create', { name: $('new-name').value, rules: chosenRules() });
    $('create').reset();
    showBreak();
    await refresh();
  } catch (error) {
    $('error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

window.addEventListener('hashchange', takeKey);
takeKey();
