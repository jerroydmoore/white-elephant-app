import { el, giftLabel, post, storageKey } from './common.js';

// Recording a turn, shared by the current player's screen and the host bar.
// Clicking a [data-turn] button opens its dialog; the server then moves the game on.
const PLAYER_KEY = storageKey('player');
const HOST_KEY = storageKey('host');
const $ = (id) => document.getElementById(id);

let state = null;
let turnOf = null; // whose turn the open dialog is recording,
let isFinal = false; // and whether it's their final steal
let listed = '';
let sending = false;

const stealable = () => state.gifts.filter((gift) => gift.canSteal);

for (const button of document.querySelectorAll('[data-turn]')) {
  button.addEventListener('click', () => openDialog(button.dataset.turn));
}

function openDialog(kind) {
  turnOf = state.current.name;
  isFinal = state.final;
  const mine = state.me?.name === turnOf;
  const held = state.gifts.find((gift) => gift.holder === turnOf)?.name ?? 'gift';
  $(`${kind}-title`).textContent = {
    open: mine ? 'What did you open?' : `What did ${turnOf} open?`,
    keep: mine ? `Keep your ${held}?` : `Is ${turnOf} keeping their ${held}?`,
    steal: mine ? 'Which gift are you stealing?' : `Which gift is ${turnOf} stealing?`,
  }[kind];
  $(`${kind}-error`).textContent = '';
  $('swap-note').textContent = isFinal ? `It's a swap: the other person gets the ${held}.` : '';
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
        giftLabel(gift),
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
    const headers = location.pathname.endsWith('/host') ? { 'X-Host-Key': localStorage.getItem(HOST_KEY) ?? '' } : {};
    try {
      await post(
        `api/turn/${kind}`,
        { current: turnOf, final: isFinal, player: localStorage.getItem(PLAYER_KEY), ...details(new FormData(event.target)) },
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
submitWith('keep', () => ({}));

export function renderTurn(next) {
  state = next;
  const nothingToSteal = stealable().length === 0;
  for (const button of document.querySelectorAll('[data-turn="steal"]')) button.disabled = nothingToSteal;
  $('no-steal').hidden = !nothingToSteal;
  // The final steal is a swap or nothing, so there's no gift to open.
  for (const button of document.querySelectorAll('[data-turn="open"]')) button.hidden = state.final;
  for (const button of document.querySelectorAll('[data-turn="keep"]')) button.hidden = !state.final;

  // Someone else recorded this turn while the dialog was open.
  if (state.current?.name !== turnOf || state.final !== isFinal) {
    for (const kind of ['open', 'steal', 'keep']) $(`${kind}-dialog`).close();
  } else if ($('steal-dialog').open) {
    listGifts();
  }
}
