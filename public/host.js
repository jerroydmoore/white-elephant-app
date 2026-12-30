import { el, post, request } from './common.js';

// Host mode: the ordinary player page, opened at /host, with controls for running the turns.
const STORAGE_KEY = 'white-elephant-host';
const $ = (id) => document.getElementById(id);
const hosting = location.pathname === '/host';

let state = null;
let busy = false;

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

const send = (action, body) => attempt(() => post(`/api/host/${action}`, body, hostHeaders()));
const turnSeen = () => ({ current: state.current?.name ?? null });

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
    detail: 'They lose their card and their place in line.',
    yes: 'Remove',
  });
  if (yes) send('remove', { name });
}

if (hosting) {
  document.title = 'White Elephant: host';
  takeKey();
  window.addEventListener('hashchange', takeKey);

  $('advance').addEventListener('click', () =>
    state.phase === 'lobby' ? send('start') : send('next', turnSeen()),
  );
  $('back').addEventListener('click', () => send('back', turnSeen()));
  $('reset').addEventListener('click', async () => {
    const yes = await confirmFirst({
      title: 'Start a new game?',
      detail: 'This clears everyone and their cards. People will need to join again.',
      yes: 'Clear and start over',
    });
    if (yes) send('reset');
  });
  $('invite').addEventListener('click', () =>
    attempt(async () => {
      const { svg } = await request('/api/host/invite', { headers: hostHeaders() });
      $('invite-qr').src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      $('invite-dialog').showModal();
    }),
  );
}

export function renderHost(next) {
  if (!hosting) return;
  state = next;
  const { players, phase } = state;
  const hasKey = Boolean(localStorage.getItem(STORAGE_KEY));
  const waiting = players.some((p) => !p.done && !p.current);

  document.body.classList.add('hosting');
  $('host-bar').hidden = false;
  $('host-tools').hidden = !hasKey;
  $('host-status').textContent = hasKey
    ? hostStatus(state)
    : 'To run the turns, ask a host to invite you.';

  $('advance').textContent = phase === 'lobby' ? 'Start the game' : waiting ? 'Next turn' : 'Finish';
  $('advance').hidden = !hasKey || phase === 'finished';
  $('advance').disabled = !players.length;
  $('back').hidden = !hasKey || phase === 'lobby';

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

function hostStatus({ players, current, next, phase }) {
  if (phase === 'finished') return "That's everyone!";
  if (phase === 'lobby') return players.length ? `${players.length} in the game` : 'Waiting for players';
  return next ? `${current.name} is up. Next: ${next}` : `${current.name} is up. Last turn`;
}
