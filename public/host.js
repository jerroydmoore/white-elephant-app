import { el, giftItems, post, request, storageKey } from './common.js';

// Controls for running the turns, added to the player page on phones that have the host key.
const STORAGE_KEY = storageKey('host');
const $ = (id) => document.getElementById(id);

let state = null;
let busy = false;
let editing = null; // id of the gift in the edit dialog

const hostHeaders = (key = localStorage.getItem(STORAGE_KEY) ?? '') => ({ 'X-Host-Key': key });

// The key arrives in the link. Once it checks out, move it out of the address bar so it
// isn't shared by accident.
async function takeKey() {
  const key = location.hash.slice(1);
  if (!key) return;
  try {
    await request('api/host/invite', { headers: hostHeaders(key) });
    localStorage.setItem(STORAGE_KEY, key);
    history.replaceState(null, '', location.pathname);
    $('host-error').textContent = '';
  } catch (error) {
    $('host-error').textContent = error.message;
  }
  if (state) renderHost(state);
}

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

function editableGift(gift) {
  const [item] = giftItems([gift]);
  const button = el('button', { type: 'button' }, 'Edit');
  button.setAttribute('aria-label', `Edit ${gift.name}`);
  button.addEventListener('click', () => edit(gift));
  item.classList.add('editable');
  item.append(button);
  return item;
}

function edit({ id, name, holder }) {
  editing = id;
  $('edit-title').textContent = `Edit ${holder}'s gift`;
  $('edit-name').value = name;
  $('edit-error').textContent = '';
  $('edit-dialog').showModal();
}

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
$('break-skip').addEventListener('click', () => send('break', { minutes: 0 }));
$('break-change').addEventListener('click', () => {
  $('break-minutes').value = Math.ceil(state.breakLeft / 60_000);
  $('break-error').textContent = '';
  $('break-dialog').showModal();
});
$('break-cancel').addEventListener('click', () => $('break-dialog').close());
$('break-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await post('api/host/break', { minutes: Number($('break-minutes').value) }, hostHeaders());
    $('break-dialog').close();
  } catch (error) {
    $('break-error').textContent = error.message;
  }
});
$('invite').addEventListener('click', () =>
  attempt(async () => {
    const { svg } = await request('api/host/invite', { headers: hostHeaders() });
    $('invite-qr').src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    $('invite-dialog').showModal();
  }),
);

export function renderHost(next) {
  state = next;
  const { players, gifts, phase, current, me, breakLeft } = state;
  const hasKey = Boolean(localStorage.getItem(STORAGE_KEY));

  // Without the key there's no bar, unless it has to say that a host link didn't work.
  const showBar = hasKey || Boolean($('host-error').textContent);
  document.body.classList.toggle('hosting', showBar);
  $('host-bar').hidden = !showBar;
  $('host-tools').hidden = !hasKey;
  $('host-status').textContent = hasKey ? hostStatus(state) : '';

  // Hosts can fix a typo right in the list of gifts.
  if (hasKey) $('gifts').replaceChildren(...gifts.map(editableGift));

  const onBreak = breakLeft !== null;
  $('host-break').hidden = !hasKey || !onBreak;
  if (!onBreak) $('break-dialog').close();
  $('start').hidden = !hasKey || phase !== 'lobby';
  $('start').disabled = !players.length;
  // On a host's own turn, the same two choices are already in the page above.
  $('host-turn').hidden = !hasKey || phase !== 'playing' || onBreak || current.name === me?.name;
  $('back').hidden = !hasKey || !state.canGoBack;
  $('back').textContent = phase === 'finished' ? 'Undo game over' : 'Back';

  $('add').hidden = Boolean(state.closed);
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

function hostStatus({ players, current, next, final, finalNext, phase, breakLeft }) {
  if (phase === 'finished') return 'The game is over';
  if (phase === 'lobby') return players.length ? `${players.length} in the game` : 'Waiting for players';
  if (breakLeft !== null) return `On a break. Next: ${current.name}`;
  if (final) return `${current.name} can steal or keep`;
  if (finalNext) return `${current.name} is up. Next: ${finalNext}, final steal`;
  return next ? `${current.name} is up. Next: ${next}` : `${current.name} is up. No one left after this`;
}
