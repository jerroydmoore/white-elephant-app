import { request, storageKey } from './common.js';

const $ = (id) => document.getElementById(id);
const page = location.pathname.split('/').pop(); // '', 'host' or 'spectate'

const missing = new URLSearchParams(location.search).get('missing');
if (missing) {
  $('error').textContent = `There's no game with the code ${missing}.`;
  history.replaceState(null, '', location.pathname);
}

$('find').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('error').textContent = '';
  try {
    const { code } = await request(`api/games/${encodeURIComponent($('code').value.trim())}`);
    location.href = `g/${code}/`;
  } catch (error) {
    $('error').textContent = error.message;
  }
});

request('api/requests')
  .then(({ open }) => { $('host').hidden = !open; })
  .catch(() => {}); // only the link is missing

// Links and phones from before games had codes belong to the imported game.
const OLD_PLAYER = 'white-elephant-player';
const OLD_HOST = 'white-elephant-host';
async function followOldLink() {
  const player = localStorage.getItem(OLD_PLAYER);
  const hostKey = location.hash.slice(1) || localStorage.getItem(OLD_HOST);
  if (!page && !player) return;
  const { code } = await request('api/imported');
  if (!code) return;
  if (player) localStorage.setItem(storageKey('player', code), player);
  if (hostKey) localStorage.setItem(storageKey('host', code), hostKey);
  localStorage.removeItem(OLD_PLAYER);
  localStorage.removeItem(OLD_HOST);
  location.replace(`g/${code}/${page === 'spectate' ? page : ''}`);
}
followOldLink().catch(() => {}); // the form still works
