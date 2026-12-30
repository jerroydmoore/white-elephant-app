import { el, post, stealCount } from './common.js';

// Recording a turn, shared by the current player's screen and the host bar.
// Clicking either [data-turn] button opens a dialog; the server then moves the game on.
const PLAYER_KEY = 'white-elephant-player';
const HOST_KEY = 'white-elephant-host';
const $ = (id) => document.getElementById(id);

let state = null;
let turnOf = null; // whose turn the open dialog is recording
let listed = '';
let sending = false;

const stealable = () => state.gifts.filter((gift) => gift.canSteal);

for (const button of document.querySelectorAll('[data-turn]')) {
  button.addEventListener('click', () => openDialog(button.dataset.turn));
}

function openDialog(kind) {
  turnOf = state.current.name;
  const mine = state.me?.name === turnOf;
  $(`${kind}-title`).textContent = {
    open: mine ? 'What did you open?' : `What did ${turnOf} open?`,
    steal: mine ? 'Which gift are you stealing?' : `Which gift is ${turnOf} stealing?`,
  }[kind];
  $(`${kind}-error`).textContent = '';
  if (kind === 'open') $('gift-name').value = '';
  listed = '';
  listGifts();
  $(`${kind}-dialog`).showModal();
}

function listGifts() {
  const gifts = stealable();
  const signature = JSON.stringify(gifts);
  if (signature === listed) return; // keep the current selection
  listed = signature;
  $('steal-list').replaceChildren(
    ...gifts.map((gift) =>
      el(
        'label',
        {},
        el('input', { type: 'radio', name: 'gift', value: gift.id, required: true }),
        el(
          'span',
          {},
          el('strong', {}, `${gift.name} (${gift.holder})`),
          el('small', {}, stealCount(gift)),
        ),
      ),
    ),
  );
}

function submitWith(kind, details) {
  $(`${kind}-form`).addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    sending = true;
    $(`${kind}-error`).textContent = '';
    const headers = location.pathname === '/host' ? { 'X-Host-Key': localStorage.getItem(HOST_KEY) ?? '' } : {};
    try {
      await post(
        `/api/turn/${kind}`,
        { current: turnOf, player: localStorage.getItem(PLAYER_KEY), ...details(new FormData(event.target)) },
        headers,
      );
      $(`${kind}-dialog`).close();
    } catch (error) {
      $(`${kind}-error`).textContent = error.message;
    } finally {
      sending = false;
    }
  });
  $(`${kind}-cancel`).addEventListener('click', () => $(`${kind}-dialog`).close());
}
submitWith('open', (form) => ({ gift: form.get('name') }));
submitWith('steal', (form) => ({ giftId: form.get('gift') }));

export function renderTurn(next) {
  state = next;
  const nothingToSteal = stealable().length === 0;
  for (const button of document.querySelectorAll('[data-turn="steal"]')) button.disabled = nothingToSteal;
  $('no-steal').hidden = !nothingToSteal;

  // Someone else recorded this turn while the dialog was open.
  if (state.current?.name !== turnOf) {
    $('open-dialog').close();
    $('steal-dialog').close();
  } else if ($('steal-dialog').open) {
    listGifts();
  }
}
