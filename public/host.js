import { el, giftLabel, post, request } from './common.js';

// Host mode: the ordinary player page, opened at /host, with controls for running the turns.
const STORAGE_KEY = 'white-elephant-host';
const $ = (id) => document.getElementById(id);
const hosting = location.pathname.endsWith('/host');

let state = null;
let busy = false;
let editing = null; // id of the gift in the edit dialog

// The key arrives in the link; move it out of the address bar so it isn't shared by accident.
function takeKey() {
  if (location.hash.length <= 1) return;
  localStorage.setItem(STORAGE_KEY, location.hash.slice(1));
  history.replaceState(null, '', location.pathname);
  if (state) renderHost(state);
}

const hostHeaders = () => ({ 'X-Host-Key': localStorage.getItem(STORAGE_KEY) ?? '' });

async function attempt(action) {
  if (busy) return;
  busy = true;
  $('host-error').textContent = '';
  try {
    await action();
  } catch (error) {
    $('host-error').textContent = error.message;
  } finally {
    busy = false;
  }
}

const send = (action, body) => attempt(() => post(`api/host/${action}`, body, hostHeaders()));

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

async function remove(name) {
  const yes = await confirmFirst({
    title: `Remove ${name}?`,
    detail: 'They lose their place in line, and any gift they have leaves the game. You can\'t go back to earlier turns after this.',
    yes: 'Remove',
  });
  if (yes) send('remove', { name });
}

function edit({ id, name, holder }) {
  editing = id;
  $('edit-title').textContent = `Edit ${holder}'s gift`;
  $('edit-name').value = name;
  $('edit-error').textContent = '';
  $('edit-dialog').showModal();
}

if (hosting) {
  document.title = 'White Elephant: host';
  takeKey();
  window.addEventListener('hashchange', takeKey);

  $('start').addEventListener('click', () => send('start'));
  $('back').addEventListener('click', () => send('back', { current: state.current?.name ?? null, final: state.final }));
  $('add').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('add-error').textContent = '';
    try {
      await post('api/join', { name: $('add-name').value });
      $('add-name').value = '';
    } catch (error) {
      $('add-error').textContent = error.message;
    }
  });
  $('edit-cancel').addEventListener('click', () => $('edit-dialog').close());
  $('edit-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('edit-error').textContent = '';
    try {
      await post('api/host/rename', { giftId: editing, name: $('edit-name').value }, hostHeaders());
      $('edit-dialog').close();
    } catch (error) {
      $('edit-error').textContent = error.message;
    }
  });
  $('reset').addEventListener('click', async () => {
    const yes = await confirmFirst({
      title: 'Start a new game?',
      detail: 'This clears everyone, their cards and the gifts. People will need to join again.',
      yes: 'Clear and start over',
    });
    if (yes) send('reset');
  });
  $('invite').addEventListener('click', () =>
    attempt(async () => {
      const { svg } = await request('api/host/invite', { headers: hostHeaders() });
      $('invite-qr').src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      $('invite-dialog').showModal();
    }),
  );
}

export function renderHost(next) {
  if (!hosting) return;
  state = next;
  const { players, gifts, phase, current, me } = state;
  const hasKey = Boolean(localStorage.getItem(STORAGE_KEY));

  document.body.classList.add('hosting');
  $('host-bar').hidden = false;
  $('host-tools').hidden = !hasKey;
  $('host-status').textContent = hasKey
    ? hostStatus(state)
    : 'To run the turns, ask a host to invite you.';

  $('start').hidden = !hasKey || phase !== 'lobby';
  $('start').disabled = !players.length;
  // On a host's own turn, the same two choices are already in the page above.
  $('host-turn').hidden = !hasKey || phase !== 'playing' || current.name === me?.name;
  $('back').hidden = !hasKey || !state.canGoBack;
  $('back').textContent = phase === 'finished' ? 'Undo game over' : 'Back';

  $('add').hidden = !state.canJoin;
  $('edit-section').hidden = !gifts.length;
  $('editable').replaceChildren(
    ...gifts.map((gift) => {
      const button = el('button', { type: 'button' }, 'Edit');
      button.setAttribute('aria-label', `Edit ${gift.name}`);
      button.addEventListener('click', () => edit(gift));
      const label = giftLabel(gift);
      label.classList.add('name');
      return el('li', {}, label, button);
    }),
  );
  $('remove-section').hidden = !players.length;
  $('removable').replaceChildren(
    ...players.map(({ name }) => {
      const button = el('button', { type: 'button' }, 'Remove');
      button.setAttribute('aria-label', `Remove ${name}`);
      button.addEventListener('click', () => remove(name));
      return el('li', {}, el('span', { className: 'name' }, name), button);
    }),
  );
}

function hostStatus({ players, current, next, final, finalNext, phase }) {
  if (phase === 'finished') return 'The game is over';
  if (phase === 'lobby') return players.length ? `${players.length} in the game` : 'Waiting for players';
  if (final) return `${current.name} can steal or keep`;
  if (finalNext) return `${current.name} is up. Next: ${finalNext}, final steal`;
  return next ? `${current.name} is up. Next: ${next}` : `${current.name} is up. No one left after this`;
}
