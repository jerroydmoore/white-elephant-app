import { post } from './common.js';
import { rulesForm } from './rules-form.js';

// The whole request is in the link, after the #, which browsers don't send to servers.
const $ = (id) => document.getElementById(id);
const rules = rulesForm($('rules'), { needsLimit: true });
let token = '';
let email = '';

function show(id) {
  for (const part of ['review', 'approved', 'declined']) $(part).hidden = part !== id;
  window.scrollTo(0, 0);
}

/** A link that opens an email, already written, in the reviewer's own mail app. */
function mailto(subject, ...lines) {
  const to = encodeURIComponent(email).replace('%40', '@');
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join('\r\n\r\n'))}`;
}

function showInvite({ name, url, spectateUrl }) {
  $('approved-for').textContent = email;
  $('approved-name').textContent = name;
  $('invite').value = url;
  $('email-invite').href = mailto(
    `Your White Elephant game is ready: ${name}`,
    'Hi,',
    `Your game, ${name}, is ready. Open this link to host it:`,
    url,
    "Keep that link to yourself and anyone helping you, because whoever has it can run the game.",
    'For your guests, open this page on a TV or laptop. It shows the QR code they scan to join:',
    spectateUrl,
    'Have fun!',
  );
  show('approved');
}

async function load() {
  token = location.hash.slice(1);
  show(null);
  $('problem').textContent = '';
  try {
    if (!token) throw new Error('Open the review link from your Discord message.');
    const { request, invite } = await post('api/review/open', { token });
    email = request.email;
    $('from').textContent = email;
    $('sent').textContent = new Date(request.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    $('note').textContent = request.note || 'None';
    $('game-name').value = request.name;
    rules.write(request.rules);
    $('email-decline').href = mailto(
      `Your White Elephant request: ${request.name}`,
      'Hi,',
      `Thanks for asking to host ${request.name}. I'm not able to approve it this time.`,
    );
    if (invite) showInvite(invite);
    else show('review');
  } catch (error) {
    $('problem').textContent = error.message;
  }
}

$('review').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('review').querySelector('button');
  button.disabled = true;
  $('error').textContent = '';
  try {
    const { invite } = await post('api/review/approve', { token, name: $('game-name').value, rules: rules.read() });
    showInvite(invite);
  } catch (error) {
    $('error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
$('decline').addEventListener('click', () => show('declined'));
$('undo').addEventListener('click', () => show('review'));
$('copy').addEventListener('click', async () => {
  $('invite').select();
  try {
    await navigator.clipboard.writeText($('invite').value);
    $('copy').textContent = 'Copied';
    setTimeout(() => { $('copy').textContent = 'Copy the link'; }, 2000);
  } catch {
    // Not allowed here, but the link is selected, ready to copy by hand.
  }
});
window.addEventListener('hashchange', load);
load();
