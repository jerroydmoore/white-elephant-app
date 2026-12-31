import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { Game } from '../src/game.js';
import { lanAddress } from '../src/network.js';
import { createApp } from '../src/server.js';
import { fileStore } from '../src/store.js';

const folders = [];
const newFolder = () => {
  folders.push(mkdtempSync(join(tmpdir(), 'white-elephant-')));
  return folders.at(-1);
};
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true })));

async function startApp(folder) {
  const app = createApp({ store: fileStore(folder), baseUrl: () => 'http://party.test' });
  await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
  app.server.unref();
  return { ...app, site: `http://127.0.0.1:${app.server.address().port}` };
}
const postTo = (url, body = {}, headers = {}) => fetch(url, { method: 'POST', body: JSON.stringify(body), headers });
async function stateAt(gameUrl, playerId = '') {
  const abort = new AbortController();
  const response = await fetch(`${gameUrl}/api/events?player=${playerId}`, { signal: abort.signal });
  const { value } = await response.body.getReader().read();
  abort.abort();
  return JSON.parse(new TextDecoder().decode(value).match(/^data: (.*)$/m)[1]);
}

const folder = newFolder();
const app = await startApp(folder);
const { site } = app;
const asAdmin = { 'x-admin-key': app.adminKey };
const create = async (name) => {
  const { code } = await (await postTo(`${site}/api/admin/create`, { name }, asAdmin)).json();
  return app.listGames().find((game) => game.code === code);
};
const { code, hostKey } = await create('2026 party');
const base = `${site}/g/${code}`;
const readGame = (which = code) => JSON.parse(readFileSync(join(folder, 'games', `${which}.json`), 'utf8'));
const post = (path, body, headers) => postTo(base + path, body, headers);
const asHost = () => ({ 'x-host-key': hostKey });
const firstEvent = (playerId) => stateAt(base, playerId);

test('pages, assets and the QR code are served', async () => {
  for (const path of ['/', '/host', '/spectate', '/admin', '/landing.js', '/admin.js', '/join.js', '/turn.js', '/host.js', '/spectate.js', '/history.js', '/common.js', '/styles.css', '/favicon.svg']) {
    assert.equal((await fetch(site + path)).status, 200, path);
  }
  for (const path of ['/', '/spectate', '/history']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  const qr = await fetch(`${base}/qr.svg`);
  assert.match(qr.headers.get('content-type'), /svg/);
  assert.match(await qr.text(), /<svg/);
  assert.equal((await fetch(`${site}/../package.json`)).status, 404);
});

test('pages only use relative links, so the app works under a sub-path', async () => {
  for (const file of readdirSync(new URL('../public/', import.meta.url)).filter((name) => /\.(html|js)$/.test(name))) {
    const text = readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /(href|src)="\/|['"`]\/(api|qr|g|admin|host|spectate)\b(?!'\))/, file);
  }
  // Redirects too. fetch() resolves them the way a browser does.
  const where = async (path) => new URL((await fetch(site + path)).url);
  assert.equal((await where(`/g/${code}`)).pathname, `/g/${code}/`);
  assert.equal((await where(`/g/${code}/host`)).pathname, `/g/${code}/`); // old host links
  for (const path of ['/g/ZZZZ', '/g/ZZZZ/', '/g/ZZZZ/host']) {
    const { pathname, search } = await where(path);
    assert.equal(pathname + search, '/?missing=ZZZZ');
  }
  for (const path of [`/g/${code}`, `/g/${code}/host`, '/g/ZZZZ/']) {
    const { headers } = await fetch(site + path, { redirect: 'manual' });
    assert.doesNotMatch(headers.get('location'), /^\/|^http/);
  }
});

test('a guest can join, and is saved and shown on every screen', async () => {
  const response = await post('/api/join', { name: 'Ana' });
  assert.equal(response.status, 201);
  const { id } = await response.json();
  const state = await firstEvent();
  assert.equal(state.players[0].name, 'Ana');
  assert.equal(state.joinUrl, `http://party.test/g/${code}/`);
  assert.equal(readGame().game.players[0].name, 'Ana');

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
  assert.ok(!JSON.stringify(state).includes(hostKey));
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
  const idOf = (name) => readGame().game.players.find((p) => p.name === name).id;
  const steal = (player) => post('/api/turn/steal', { current: 'Ben', giftId: gifts[0].id, player });
  assert.equal((await steal(undefined)).status, 403);
  assert.equal((await steal(idOf('Ana'))).status, 403);
  assert.equal((await steal(idOf('Ben'))).status, 200);
  const state = await firstEvent();
  assert.equal(state.gifts[0].holder, 'Ben');
  assert.equal(state.current.name, 'Ana');
  for (const { id } of readGame().game.players) assert.ok(!JSON.stringify(state).includes(id));
});

test('only a host can invite another host', async () => {
  assert.equal((await fetch(`${base}/api/host/invite`)).status, 403);
  const invite = await (await fetch(`${base}/api/host/invite`, { headers: asHost() })).json();
  assert.equal(invite.url, `http://party.test/g/${code}/#${hostKey}`);
  assert.match(invite.svg, /<svg/);
});

test('the history tells what happened, without private ids', async () => {
  const story = await (await fetch(`${base}/api/history`)).json();
  assert.equal(story.name, '2026 party');
  assert.deepEqual(story.events.map(({ at, ...event }) => event), [
    { type: 'join', player: 'Ana' },
    { type: 'start' },
    { type: 'join', player: 'Ben' },
    { type: 'open', player: 'Ana', gift: 'Teacup' },
    { type: 'steal', player: 'Ben', from: 'Ana', gift: 'Teacup' },
  ]);
  assert.ok(story.events.every(({ at }) => Math.abs(Date.now() - at) < 60_000));
  for (const { id } of readGame().game.players) assert.ok(!JSON.stringify(story).includes(id));
});

test('games are separate, each with its own host key', async () => {
  const other = await create('  Office   party ');
  const otherBase = `${site}/g/${other.code}`;
  assert.equal(other.name, 'Office party');
  assert.notEqual(other.hostKey, hostKey);
  assert.equal((await postTo(`${otherBase}/api/join`, { name: 'Ana' })).status, 201);
  assert.equal((await postTo(`${otherBase}/api/host/start`, {}, asHost())).status, 403);
  assert.equal((await stateAt(otherBase)).phase, 'lobby');
  assert.equal((await firstEvent()).players.length, 2);

  // Codes work in any case.
  assert.equal((await (await fetch(`${site}/api/games/${other.code.toLowerCase()}`)).json()).code, other.code);
  assert.equal((await stateAt(`${site}/g/${other.code.toLowerCase()}`)).players.length, 1);
  assert.equal((await fetch(`${site}/api/games/ZZZZ`)).status, 400);
});

test('only the admin can list, create, rename or delete games', async () => {
  for (const headers of [{}, { 'x-admin-key': 'wrong' }, asHost()]) {
    assert.equal((await fetch(`${site}/api/admin/games`, { headers })).status, 403);
    for (const action of ['create', 'rename', 'delete']) {
      assert.equal((await postTo(`${site}/api/admin/${action}`, { code, name: 'x' }, headers)).status, 403);
    }
  }
  const admin = (action, body) => postTo(`${site}/api/admin/${action}`, body, asAdmin);
  assert.equal((await admin('create', { name: ' ' })).status, 400);
  const spare = await create('Practice');
  assert.equal((await admin('rename', { code: spare.code, name: 'Dry run' })).status, 200);
  const { games } = await (await fetch(`${site}/api/admin/games`, { headers: asAdmin })).json();
  assert.equal(games.find((game) => game.code === spare.code).name, 'Dry run');
  assert.equal((await admin('delete', { code: spare.code })).status, 200);
  assert.equal((await fetch(`${site}/g/${spare.code}/api/history`)).status, 404);
  assert.deepEqual(readdirSync(join(folder, 'games', 'deleted')), [`${spare.code}.json`]);
});

test('games and keys survive a restart, even next to a damaged file', async () => {
  writeFileSync(join(folder, 'games', 'BRKN.json'), '{ "code":');
  const { error } = console;
  console.error = () => {};
  const again = await startApp(folder);
  console.error = error;
  assert.equal(again.adminKey, app.adminKey);
  assert.deepEqual(again.listGames(), app.listGames());
  assert.deepEqual(await stateAt(`${again.site}/g/${code}`), await firstEvent());
  assert.equal(readFileSync(join(folder, 'games', 'BRKN.json'), 'utf8'), '{ "code":');
});

test('a game is archived a day after it ends', async () => {
  const old = newFolder();
  const store = fileStore(old);
  const finished = (hoursAgo) => {
    const game = new Game({}, undefined, () => Date.now() - hoursAgo * 60 * 60 * 1000);
    game.join('Ana');
    game.start();
    game.open('Mug');
    return game;
  };
  store.save({ code: 'NEWR', name: 'Newer', hostKey: 'k', game: finished(23) });
  store.save({ code: 'LDER', name: 'Older', hostKey: 'k', game: finished(25) });
  const { site: there } = await startApp(old);
  assert.equal((await stateAt(`${there}/g/NEWR`)).canGoBack, true);
  assert.equal((await stateAt(`${there}/g/LDER`)).canGoBack, false);
  const asKeeper = { 'x-host-key': 'k' };
  assert.equal((await postTo(`${there}/g/LDER/api/host/back`, {}, asKeeper)).status, 400);
  assert.equal((await postTo(`${there}/g/LDER/api/host/remove`, { name: 'Ana' }, asKeeper)).status, 400);
  const [gift] = (await stateAt(`${there}/g/LDER`)).gifts;
  assert.equal((await postTo(`${there}/g/LDER/api/host/rename`, { giftId: gift.id, name: 'Cup' }, asKeeper)).status, 200);
});

test('a new game keeps the rules it was created with', async () => {
  const make = (rules) => postTo(`${site}/api/admin/create`, { name: 'Ruled', rules }, asAdmin);
  assert.equal((await make({ maxSteals: 0 })).status, 400);
  const made = await (await make({ maxSteals: 3, maxPlayers: 2, breakAfter: null })).json();
  const rules = { maxSteals: 3, maxPlayers: 2, breakAfter: null, breakMinutes: 10 };
  assert.deepEqual(readGame(made.code).game.rules, rules);
  const url = `${site}/g/${made.code}`;
  assert.deepEqual((await stateAt(url)).rules, rules);
  for (const [name, status] of [['Ana', 201], ['Ben', 201], ['Cy', 400]]) {
    assert.equal((await postTo(`${url}/api/join`, { name })).status, status);
  }
  assert.equal(app.listGames().find((game) => game.code === made.code).maxPlayers, 2);
});

test('hosts control the break, and every screen hears when it runs out', async () => {
  const place = newFolder();
  const game = new Game();
  for (let i = 0; i < 25; i += 1) game.join(`P${i}`);
  game.start();
  for (let i = 0; i < 20; i += 1) game.open(`Gift ${i}`);
  fileStore(place).save({ code: 'BRKS', name: 'Break', hostKey: 'k', game });
  const { site: there } = await startApp(place);
  const url = `${there}/g/BRKS`;
  const change = (minutes, headers = { 'x-host-key': 'k' }) => postTo(`${url}/api/host/break`, { minutes }, headers);
  assert.ok((await stateAt(url)).breakLeft > 9 * 60_000);
  assert.equal((await change(0, {})).status, 403);
  assert.equal((await change(5)).status, 200);

  const abort = new AbortController();
  const reader = (await fetch(`${url}/api/events`, { signal: abort.signal })).body.getReader();
  const next = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value).match(/^data: (.*)$/m)[1]);
  assert.ok((await next()).breakLeft <= 5 * 60_000);
  assert.equal((await change(0.005)).status, 200); // 0.3 seconds
  assert.ok((await next()).breakLeft <= 300);
  assert.equal((await next()).breakLeft, null);
  abort.abort();
  assert.equal((await change(0)).status, 400);
});

/** What an earlier version saved: no log of moves, and only one game. */
function oldSave(game, key = 'old-host-key') {
  const { events, finishedAt, archived, ...rest } = JSON.parse(JSON.stringify(game));
  return JSON.stringify({ hostKey: key, game: rest });
}

test('game.json is imported once, with its moves worked out from the undo steps', async () => {
  const game = new Game();
  const ids = ['Ana', 'Ben', 'Cy'].map((name) => game.join(name).id);
  game.start();
  const up = () => game.view().current.name;
  const steal = (name) => game.steal(game.gifts.find((g) => g.name === name).id);
  const [first] = [up()];
  game.open('Mug');
  const second = up();
  steal('Mug');
  game.open('Socks'); // the first person, who was robbed
  const third = up();
  game.open('Lamp');
  steal('Lamp'); // the final steal, a swap
  game.keep();

  const place = newFolder();
  const original = oldSave(game);
  writeFileSync(join(place, 'game.json'), original);
  const { log } = console;
  console.log = () => {};
  const imported = await startApp(place);
  const [{ code: newCode, ...entry }] = imported.listGames();
  assert.deepEqual(entry, { name: 'First game', hostKey: 'old-host-key', createdAt: null, phase: 'finished', players: 3, maxPlayers: null });
  assert.equal((await (await fetch(`${imported.site}/api/imported`)).json()).code, newCode);

  const url = `${imported.site}/g/${newCode}`;
  const { events } = await (await fetch(`${url}/api/history`)).json();
  assert.deepEqual(events.map(({ at, ...event }) => event), [
    { type: 'start' },
    { type: 'open', player: first, gift: 'Mug' },
    { type: 'steal', player: second, from: first, gift: 'Mug' },
    { type: 'open', player: first, gift: 'Socks' },
    { type: 'open', player: third, gift: 'Lamp' },
    { type: 'steal', player: first, from: third, gift: 'Lamp', swap: 'Socks' },
    { type: 'keep', player: third, gift: 'Socks' },
  ]);
  const state = await stateAt(url, ids[0]);
  assert.deepEqual(state.gifts, game.view().gifts.map((gift) => ({ ...gift, canSteal: false })));
  assert.equal(state.me.name, 'Ana'); // phones keep working

  // A later version saved an empty count of steals, before and after the import.
  const file = join(place, 'games', `${newCode}.json`);
  const damaged = JSON.parse(readFileSync(file, 'utf8'));
  damaged.game.thefts = {};
  writeFileSync(file, JSON.stringify(damaged));
  const { site: repaired } = await startApp(place);
  assert.deepEqual((await stateAt(`${repaired}/g/${newCode}`)).gifts, state.gifts);
  const empty = newFolder();
  const uncounted = JSON.parse(original);
  uncounted.game.thefts = {};
  writeFileSync(join(empty, 'game.json'), JSON.stringify(uncounted));
  const fresh = await startApp(empty);
  assert.deepEqual((await stateAt(`${fresh.site}/g/${fresh.listGames()[0].code}`)).gifts, state.gifts);

  // The original is kept, and starting again doesn't import it twice.
  assert.equal(readFileSync(join(place, 'game.json.imported'), 'utf8'), original);
  assert.ok(!readdirSync(place).includes('game.json'));
  assert.equal((await startApp(place)).listGames().length, 1);
  writeFileSync(join(place, 'game.json'), original); // as if it stopped before renaming
  assert.equal((await startApp(place)).listGames().length, 1);
  assert.equal(readFileSync(join(place, 'game.json.imported'), 'utf8'), original);
  console.log = log;
});

test('an unfinished game.json can be played on, and an unreadable one is left alone', async () => {
  const game = new Game();
  for (const name of ['Ana', 'Ben', 'Cy']) game.join(name);
  game.start();
  game.open('Mug');
  game.remove(game.view().players.find((p) => !p.current && !p.done).name); // clears the undo steps
  const place = newFolder();
  writeFileSync(join(place, 'game.json'), oldSave(game));
  const { log, error } = console;
  console.log = () => {};
  console.error = () => {};
  const { site: there, listGames } = await startApp(place);
  const url = `${there}/g/${listGames()[0].code}`;
  const { current } = await stateAt(url);
  assert.equal(current.name, game.view().current.name);
  const body = { current: current.name, gift: 'Socks' };
  assert.equal((await postTo(`${url}/api/turn/open`, body, { 'x-host-key': 'old-host-key' })).status, 200);
  const { events } = await (await fetch(`${url}/api/history`)).json();
  assert.deepEqual(events.map(({ type }) => type), ['gap', 'open']);

  const broken = newFolder();
  writeFileSync(join(broken, 'game.json'), '{ oops');
  assert.deepEqual((await startApp(broken)).listGames(), []);
  assert.equal(readFileSync(join(broken, 'game.json'), 'utf8'), '{ oops');
  Object.assign(console, { log, error });
});

test('the QR address prefers a real adapter over a VPN', () => {
  const entry = (address) => [{ family: 'IPv4', internal: false, address }];
  assert.equal(lanAddress({ utun3: entry('10.8.0.2'), en0: entry('192.168.1.5') }), '192.168.1.5');
  assert.equal(lanAddress({ lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }] }), null);
});
