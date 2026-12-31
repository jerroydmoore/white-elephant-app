import { post, request } from './common.js';
import { rulesForm } from './rules-form.js';

const $ = (id) => document.getElementById(id);
const rules = rulesForm($('rules'), { needsLimit: true });

request('api/requests')
  .then(({ open }) => {
    $('request').hidden = !open;
    $('closed').hidden = open;
  })
  .catch((error) => {
    $('closed').textContent = error.message;
    $('closed').hidden = false;
  });

$('request').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('request').querySelector('button');
  const email = $('email').value.trim();
  button.disabled = true;
  $('error').textContent = '';
  try {
    await post('api/requests', { email, name: $('game-name').value, note: $('note').value, rules: rules.read() });
    $('sent-to').textContent = email;
    $('request').hidden = true;
    $('done').hidden = false;
    window.scrollTo(0, 0);
  } catch (error) {
    $('error').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
