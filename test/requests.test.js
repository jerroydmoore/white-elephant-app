import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { discordNotifier, requestMessage, userIds } from '../src/discord.js';
import { DEFAULT_LIMITS, hostRequests, networkOf, readLimits } from '../src/requests.js';
import { createApp } from '../src/server.js';
import { fileStore } from '../src/store.js';

const folder = mkdtempSync(join(tmpdir(), 'white-elephant-'));
after(() => rmSync(folder, { recursive: true }));
const sent = [];
const { server, adminKey, listGames } = createApp({
  store: fileStore(folder),
  baseUrl: () => 'http://party.test',
  notify: async (request) => { sent.push(request); },
});
await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
server.unref();
const site = `http://127.0.0.1:${server.address().port}`;
const post = async (path, body, from) => {
  const headers = from ? { 'x-forwarded-for': from } : {};
  const response = await fetch(`${site}/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers });
  return { status: response.status, body: await response.json() };
};
const rules = { maxSteals: 3, maxPlayers: 12, breakAfter: null, breakMinutes: 10 };
const ask = { email: 'ana@example.com', name: "Ana's party", note: 'Hi!\nIt is on Friday 🎁', rules };
const quietly = async (work) => {
  const { error } = console;
  console.error = () => {};
  try { return await work(); } finally { console.error = error; }
};

test('a request reaches the reviewers without being saved, and becomes one game', async () => {
  const answer = await post('requests', ask, '1.1.1.1');
  assert.deepEqual(answer, { status: 201, body: {} }); // the person asking never sees the link
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /^http:\/\/party\.test\/review#/);
  assert.deepEqual(readdirSync(join(folder, 'games')), ['deleted']);

  const token = sent[0].url.split('#')[1];
  const { body: { request, invite } } = await post('review/open', { token });
  assert.equal(invite, null);
  assert.deepEqual([request.email, request.name, request.note, request.rules], [ask.email, ask.name, ask.note, rules]);

  // The reviewer can change the settings first.
  const approve = (name) => post('review/approve', { token, name, rules: { ...rules, maxPlayers: 20 } });
  const { body: approved } = await approve('Ana 2027');
  const [game, ...others] = listGames();
  assert.equal(others.length, 0);
  assert.deepEqual([game.name, game.maxPlayers], ['Ana 2027', 20]);
  assert.equal(approved.invite.url, `http://party.test/g/${game.code}/#${game.hostKey}`);
  const saved = readFileSync(join(folder, 'games', `${game.code}.json`), 'utf8');
  assert.ok(!saved.includes('ana@example.com') && !saved.includes('Friday'));

  // Approving again, or opening the link later, gives the same invite.
  assert.deepEqual((await approve('Another')).body, approved);
  assert.deepEqual((await post('review/open', { token })).body.invite, approved.invite);
  assert.equal(listGames().length, 1);
  assert.ok(!approved.invite.url.includes(adminKey) && !sent[0].url.includes(adminKey));
});

test('one request a day from each place, however the address is dressed up', async () => {
  assert.equal((await post('requests', ask, '1.1.1.1')).status, 429);
  assert.equal((await post('requests', ask, '9.9.9.9, 1.1.1.1')).status, 429); // the proxy adds the real one last
  assert.equal((await post('requests', ask, '2.2.2.2')).status, 201);
  assert.equal((await post('requests', ask, '2001:db8:1:2::5')).status, 201);
  assert.equal((await post('requests', ask, '2001:db8:1:2:aaaa::9')).status, 429);
  assert.equal(networkOf('::ffff:3.3.3.3'), '3.3.3.3');
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0');
});

test('the limits can be changed, and bad ones fall back to the usual', async () => {
  const { warn } = console;
  const warnings = [];
  console.warn = (text) => warnings.push(text);
  assert.deepEqual(readLimits({}), DEFAULT_LIMITS);
  assert.deepEqual(readLimits({ REQUESTS_PER_NETWORK: '2', REQUESTS_TOTAL: ' 3 ' }), { perNetwork: 2, total: 3 });
  assert.equal(warnings.length, 0);
  assert.deepEqual(readLimits({ REQUESTS_PER_NETWORK: '0', REQUESTS_TOTAL: 'lots' }), DEFAULT_LIMITS);
  assert.equal(warnings.length, 2);
  console.warn = warn;

  const requests = hostRequests({ secret: 's', notify: async () => {}, reviewUrl: () => 'http://x/review', limits: { perNetwork: 2, total: 3 } });
  await requests.submit(ask, 'Party', '1.1.1.1');
  await requests.submit(ask, 'Party', '1.1.1.1');
  await assert.rejects(requests.submit(ask, 'Party', '1.1.1.1'), /today's limit/);
  await requests.submit(ask, 'Party', '2.2.2.2');
  await assert.rejects(requests.submit(ask, 'Party', '3.3.3.3'), /a lot of requests/);
});

test('mistakes in a request are explained and do not use up the day', async () => {
  for (const wrong of [
    { email: 'nope' }, { email: 'a@b.co?bcc=x@y.co, z@y.co' }, { name: ' ' }, { note: 'x'.repeat(301) },
    { rules: { ...rules, maxPlayers: null } }, { rules: undefined }, { rules: { ...rules, maxSteals: 0 } },
  ]) assert.equal((await post('requests', { ...ask, ...wrong }, '3.3.3.3')).status, 400, JSON.stringify(wrong));
  assert.equal((await post('requests', ask, '3.3.3.3')).status, 201);
});

test('review links cannot be made up, changed or used for ever', async () => {
  let time = 0;
  const links = [];
  const make = (secret, notify = async ({ url }) => links.push(url.split('#')[1])) =>
    hostRequests({ secret, notify, reviewUrl: () => 'http://x/review', now: () => time });
  const requests = make('secret');
  await requests.submit(ask, 'Party', '1.1.1.1');
  const [token] = links;
  assert.equal(requests.open(token).name, 'Party');
  for (const bad of [undefined, '', 'x', `x${token}`, `${token}x`.slice(1), token.split('.')[0]]) {
    assert.throws(() => requests.open(bad), /valid/);
  }
  assert.throws(() => make('other').open(token), /valid/);
  time += 31 * 24 * 60 * 60 * 1000;
  assert.throws(() => requests.open(token), /expired/);
  await requests.submit(ask, 'Party', '1.1.1.1'); // another day

  // A request that couldn't be sent doesn't count.
  let down = true;
  const flaky = make('secret', async () => { if (down) throw new Error('down'); });
  await quietly(() => assert.rejects(flaky.submit(ask, 'Party', '1.1.1.1'), /couldn't be sent/));
  down = false;
  await flaky.submit(ask, 'Party', '1.1.1.1');
  for (let i = 0; i < 24; i += 1) await flaky.submit(ask, 'Party', `5.5.5.${i}`);
  await assert.rejects(flaky.submit(ask, 'Party', '6.6.6.6'), /a lot of requests/);
});

test('each person on the list gets a direct message, which visitors cannot dress up', async () => {
  assert.deepEqual(userIds(' 123456789012345678,223456789012345678 ,oops'), ['123456789012345678', '223456789012345678']);
  const calls = [];
  const fetch = async (url, { headers, body }) => {
    calls.push([url.replace('https://discord.com/api/v10', ''), JSON.parse(body), headers.Authorization]);
    const failed = body.includes('"bad"');
    return { ok: !failed, status: failed ? 403 : 200, json: async () => ({ id: 'dm1' }) };
  };
  const request = { ...ask, name: '``` [free](http://evil.test) @everyone', url: 'http://x/review#abc' };
  await quietly(() => discordNotifier({ token: 'T', recipients: ['bad', 'good'], fetch })(request));
  assert.deepEqual(calls.at(-1), ['/channels/dm1/messages', requestMessage(request), 'Bot T']);
  await quietly(() => assert.rejects(discordNotifier({ token: 'T', recipients: ['bad'], fetch })(request)));
  const { content, embeds, allowed_mentions: mentions } = requestMessage(request);
  assert.ok(content.includes(request.url) && !content.includes('evil'));
  assert.equal(embeds[0].fields[0].value, "```\n''' [free](http://evil.test) @everyone\n```");
  assert.deepEqual(mentions, { parse: [] });
});

test('without anyone to tell, requests are closed', async () => {
  const closed = createApp({ store: fileStore(join(folder, 'closed')), baseUrl: () => 'http://party.test' }).server;
  await new Promise((resolve) => { closed.listen(0, '127.0.0.1', resolve); });
  closed.unref();
  const url = `http://127.0.0.1:${closed.address().port}/api/requests`;
  assert.deepEqual(await (await fetch(url)).json(), { open: false });
  assert.equal((await fetch(url, { method: 'POST', body: JSON.stringify(ask) })).status, 400);
  assert.deepEqual(await (await fetch(`${site}/api/requests`)).json(), { open: true });
});
