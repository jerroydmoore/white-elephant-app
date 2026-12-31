import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lanAddress } from '../src/network.js';
import { createApp } from '../src/server.js';

let stored = {};
const app = createApp({
  store: { load: () => stored, save: (data) => { stored = JSON.parse(JSON.stringify(data)); } },
  joinUrl: () => 'http://party.test',
});
await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
app.server.unref();
const base = `http://127.0.0.1:${app.server.address().port}`;

const post = (path, body = {}, headers = {}) =>
  fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers });
const asHost = () => ({ 'x-host-key': app.hostKey });

async function firstEvent(playerId = '') {
  const abort = new AbortController();
  const response = await fetch(`${base}/api/events?player=${playerId}`, { signal: abort.signal });
  const { value } = await response.body.getReader().read();
  abort.abort();
  return JSON.parse(new TextDecoder().decode(value).match(/^data: (.*)$/m)[1]);
}

test('pages, assets and the QR code are served', async () => {
  for (const path of ['/', '/host', '/join.js', '/spectate', '/turn.js', '/host.js', '/spectate.js', '/common.js', '/styles.css', '/favicon.svg']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  const qr = await fetch(`${base}/qr.svg`);
  assert.match(qr.headers.get('content-type'), /svg/);
  assert.match(await qr.text(), /<svg/);
  assert.equal((await fetch(`${base}/../package.json`)).status, 404);
});

test('pages only use relative links, so the app works under a sub-path', async () => {
  for (const path of ['/', '/host', '/spectate', '/join.js', '/host.js', '/turn.js', '/spectate.js', '/common.js']) {
    const text = await (await fetch(base + path)).text();
    assert.doesNotMatch(text, /(href|src)="\/|['"`]\/(api|qr|host|spectate)\b(?!'\))/, path);
  }
});

test('a guest can join, and is saved and shown on every screen', async () => {
  const response = await post('/api/join', { name: 'Ana' });
  assert.equal(response.status, 201);
  const { id } = await response.json();
  const state = await firstEvent();
  assert.equal(state.players[0].name, 'Ana');
  assert.equal(state.joinUrl, 'http://party.test');
  assert.equal(stored.game.players[0].name, 'Ana');

  // Only Ana's own phone gets Ana's card, and nobody else can learn the id for it.
  assert.equal(state.me, null);
  assert.ok(!JSON.stringify(state).includes(id));
  assert.ok(!JSON.stringify(state).includes('rank'));
  const own = await firstEvent(id);
  assert.equal(own.me.ahead, 0);
  assert.ok(own.me.card.rank);
});

test('mistakes come back as readable messages', async () => {
  const duplicate = await post('/api/join', { name: 'ana' });
  assert.equal(duplicate.status, 400);
  assert.match((await duplicate.json()).error, /already/);
  const garbage = await fetch(`${base}/api/join`, { method: 'POST', body: 'nope' });
  assert.equal(garbage.status, 400);
});

test('only the host can run the game, and screens never see the key', async () => {
  assert.equal((await post('/api/host/start')).status, 403);
  assert.equal((await post('/api/host/start', {}, { 'x-host-key': 'wrong' })).status, 403);
  assert.equal((await post('/api/host/start', {}, asHost())).status, 200);
  const state = await firstEvent();
  assert.equal(state.phase, 'playing');
  assert.ok(!JSON.stringify(state).includes(app.hostKey));
});

test('two hosts recording a turn together only count once', async () => {
  await post('/api/join', { name: 'Ben' });
  const { current } = await firstEvent();
  const press = () => post('/api/turn/open', { current: current.name, gift: 'Mug' }, asHost());
  const results = await Promise.all([press(), press()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const state = await firstEvent();
  assert.equal(state.current.name, 'Ben');
  assert.deepEqual(state.gifts.map((g) => [g.name, g.holder]), [['Mug', 'Ana']]);
});

test('only a host can rename a gift', async () => {
  const [gift] = (await firstEvent()).gifts;
  const body = { giftId: gift.id, name: 'Teacup' };
  assert.equal((await post('/api/host/rename', body)).status, 403);
  assert.equal((await post('/api/host/rename', body, asHost())).status, 200);
  assert.equal((await firstEvent()).gifts[0].name, 'Teacup');
});

test('players can take their own turn, but nobody else\'s', async () => {
  const { gifts } = await firstEvent();
  const idOf = (name) => stored.game.players.find((p) => p.name === name).id;
  const steal = (player) => post('/api/turn/steal', { current: 'Ben', giftId: gifts[0].id, player });
  assert.equal((await steal(undefined)).status, 403);
  assert.equal((await steal(idOf('Ana'))).status, 403);
  assert.equal((await steal(idOf('Ben'))).status, 200);
  const state = await firstEvent();
  assert.equal(state.gifts[0].holder, 'Ben');
  assert.equal(state.current.name, 'Ana');
  for (const { id } of stored.game.players) assert.ok(!JSON.stringify(state).includes(id));
});

test('only a host can invite another host', async () => {
  assert.equal((await fetch(`${base}/api/host/invite`)).status, 403);
  const invite = await (await fetch(`${base}/api/host/invite`, { headers: asHost() })).json();
  assert.equal(invite.url, `http://party.test/host#${app.hostKey}`);
  assert.match(invite.svg, /<svg/);
});

test('the QR address prefers a real adapter over a VPN', () => {
  const entry = (address) => [{ family: 'IPv4', internal: false, address }];
  assert.equal(lanAddress({ utun3: entry('10.8.0.2'), en0: entry('192.168.1.5') }), '192.168.1.5');
  assert.equal(lanAddress({ lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }] }), null);
});
