import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { Game, GameError, chooseRules } from './game.js';
import { checkImport, importOldGame } from './import.js';
import { hostRequests, requestedRules } from './requests.js';

const PUBLIC_DIR = new URL('../public/', import.meta.url);
// Before there were several games, /host and /spectate were at the top. The landing
// page still answers there, and sends those links on to the imported game.
const SITE_PAGES = { '/': 'landing.html', '/host': 'landing.html', '/spectate': 'landing.html', '/admin': 'admin.html', '/host-a-game': 'request.html', '/review': 'review.html' };
// Hosts play too, so they use the player page; host.js adds the controls.
const GAME_PAGES = { '/': 'join.html', '/spectate': 'spectate.html', '/history': 'history.html' };
const SCRIPTS = ['landing', 'admin', 'join', 'turn', 'host', 'spectate', 'history', 'common', 'request', 'review', 'rules-form'];
const ASSETS = {
  ...Object.fromEntries(SCRIPTS.map((name) => [`/${name}.js`, 'text/javascript'])),
  '/styles.css': 'text/css',
  '/favicon.svg': 'image/svg+xml',
};
const CODE_LETTERS = '23456789BCDFGHJKMNPQRSTVWXZ'; // nothing easily confused, and no vowels to spell words
const CODE_LENGTH = 4;
const MAX_TITLE_LENGTH = 40;
const MAX_BODY_BYTES = 4096;
const HEARTBEAT_MS = 20_000;
const HOUR_MS = 60 * 60 * 1000;
const ARCHIVE_AFTER_MS = 24 * HOUR_MS;

/**
 * @param store    see store.js
 * @param baseUrl  () => string, the app's address without a trailing slash
 * @param notify   tells the reviewers that someone wants to host; see requests.js.
 *                 Without it, nobody can ask.
 * @param requestLimits  how many requests are allowed in a day; see requests.js
 */
export function createApp({ store, baseUrl, notify = null, requestLimits }) {
  const adminKey = store.adminKey();
  const requests = hostRequests({ secret: adminKey, notify, reviewUrl: () => `${baseUrl()}/review`, limits: requestLimits });
  // code -> { code, name, hostKey, createdAt, imported, game, screens }, where screens
  // maps each open response to the player id it belongs to, if any.
  const rooms = new Map();
  const open = (record) => {
    const room = { ...record, game: new Game(record.game), screens: new Map() };
    rooms.set(room.code, room);
    return room;
  };

  const save = ({ screens, breakTimer, ...record }) => store.save(record);
  const messageFor = (room, playerId) => {
    const { game } = room;
    const state = { ...game.view(), me: game.viewFor(playerId), joinUrl: gameUrl(room) };
    return `data: ${JSON.stringify(state)}\n\n`;
  };
  const broadcast = (room) => {
    for (const [screen, playerId] of room.screens) screen.write(messageFor(room, playerId));
  };
  const changed = (room) => {
    save(room);
    broadcast(room);
    watchBreak(room);
  };
  // Tell every screen when the break runs out.
  const watchBreak = (room) => {
    clearTimeout(room.breakTimer);
    const { breakLeft } = room.game;
    if (breakLeft !== null) room.breakTimer = setTimeout(() => broadcast(room), breakLeft + 50).unref();
  };
  const gameUrl = ({ code }) => `${baseUrl()}/g/${code}/`;
  const hostUrl = (room) => `${gameUrl(room)}#${room.hostKey}`;

  for (const record of store.loadAll()) watchBreak(open(record));
  try {
    importOld();
  } catch (error) {
    console.error(`game.json was not imported, and is still there. ${error.message}`);
  }
  archiveFinished();
  setInterval(archiveFinished, HOUR_MS).unref();

  /** Runs once: afterwards game.json has another name. */
  function importOld() {
    const old = store.loadOld();
    if (!old) return;
    // Already there if the app stopped between saving the game and renaming the file.
    if (![...rooms.values()].some((room) => room.imported && room.hostKey === old.hostKey)) {
      const record = importOldGame(old, { code: newCode(), name: 'First game' });
      store.save(record);
      try {
        checkImport(old, store.loadAll().find(({ code }) => code === record.code));
      } catch (error) {
        store.remove(record.code);
        throw error;
      }
      open(record);
      console.log(`Imported game.json as game ${record.code}.`);
    }
    console.log(`The original is kept at ${store.retireOld()}.`);
  }

  function archiveFinished() {
    for (const room of rooms.values()) {
      const { phase, archived, finishedAt } = room.game;
      if (phase !== 'finished' || archived || Date.now() - finishedAt < ARCHIVE_AFTER_MS) continue;
      room.game.archive();
      changed(room);
    }
  }

  function newCode() {
    for (;;) {
      const code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
      if (!rooms.has(code) && !store.has(code)) return code;
    }
  }

  function gameTitle(raw) {
    const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
    if (!name) throw new GameError('Give the game a name.');
    if ([...name].length > MAX_TITLE_LENGTH) throw new GameError(`Keep the name to ${MAX_TITLE_LENGTH} characters or fewer.`);
    return name;
  }

  function findRoom(code) {
    const room = rooms.get(String(code ?? '').toUpperCase());
    if (!room) throw new GameError("There's no game with that code.");
    return room;
  }

  function createRoom(name, rules, details = {}) {
    const room = open({
      code: newCode(),
      name: gameTitle(name),
      hostKey: newKey(),
      createdAt: Date.now(),
      imported: false,
      ...details,
      game: { rules },
    });
    save(room);
    return room;
  }

  const adminActions = {
    create: ({ name, rules }) => ({ code: createRoom(name, chooseRules(rules)).code }),
    rename: ({ code, name }) => {
      const room = findRoom(code);
      room.name = gameTitle(name);
      save(room);
    },
    delete: ({ code }) => {
      const room = findRoom(code);
      store.remove(room.code);
      rooms.delete(room.code);
      clearTimeout(room.breakTimer);
      for (const screen of room.screens.keys()) screen.end();
    },
  };

  // The game remembers which request it came from, and nothing else about it, so
  // approving twice gives the same invite.
  const inviteFor = ({ id }) => {
    const room = [...rooms.values()].find(({ requestId }) => requestId === id);
    return room ? { name: room.name, url: hostUrl(room), spectateUrl: `${gameUrl(room)}spectate` } : null;
  };
  // Having the signed link is the permission, so reviewers don't need the admin key.
  const reviewActions = {
    open: ({ token }) => {
      const { id, ...request } = requests.open(token);
      return { request, invite: inviteFor({ id }) };
    },
    approve: ({ token, name, rules }) => {
      const request = requests.open(token);
      if (!inviteFor(request)) createRoom(name, requestedRules(rules), { requestId: request.id });
      return { invite: inviteFor(request) };
    },
  };

  const listGames = () =>
    [...rooms.values()]
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .map(({ code, name, hostKey, createdAt, game }) => ({
        code,
        name,
        hostKey,
        createdAt,
        phase: game.phase,
        players: game.players.length,
        maxPlayers: game.rules.maxPlayers,
      }));

  // Hosts and the current player can all act at once. Each says whose turn they
  // were looking at, so the second press can't skip somebody.
  const checkTurn = (game, { current = null, final = false }) => {
    const now = game.view();
    if (current !== (now.current?.name ?? null) || final !== now.final) {
      throw new GameError('The turn just changed, so nothing was done. Check who is up now.');
    }
  };

  const hostActions = {
    start: (game) => game.start(),
    back: (game, body) => {
      checkTurn(game, body);
      game.back();
    },
    remove: (game, { name }) => game.remove(name),
    break: (game, { minutes }) => game.changeBreak(minutes),
    rename: (game, { giftId, name }) => game.rename(giftId, name),
  };

  // The current player can take these from their own phone, and so can any host.
  const turnActions = {
    open: (game, { gift }) => game.open(gift),
    steal: (game, { giftId }) => game.steal(giftId),
    keep: (game) => game.keep(),
  };

  async function handle(request, response) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');
    const inGame = pathname.match(/^\/g\/([A-Za-z0-9]+)(\/.*)?$/);
    if (inGame) return handleGame(request, response, inGame[1].toUpperCase(), inGame[2], searchParams);

    if (request.method === 'GET') {
      if (Object.hasOwn(SITE_PAGES, pathname)) return sendFile(response, SITE_PAGES[pathname], 'text/html');
      if (Object.hasOwn(ASSETS, pathname)) return sendFile(response, pathname.slice(1), ASSETS[pathname]);
      if (pathname === '/api/requests') return sendJson(response, 200, { open: Boolean(notify) });
      if (pathname === '/api/imported') {
        const imported = [...rooms.values()].find((room) => room.imported);
        return sendJson(response, 200, { code: imported?.code ?? null });
      }
      const wanted = pathname.match(/^\/api\/games\/(\w+)$/)?.[1];
      if (wanted) return sendJson(response, 200, { code: findRoom(wanted).code });
    }

    if (request.method === 'POST' && pathname === '/api/requests') {
      if (!notify) throw new GameError("Requests to host a game aren't open right now.");
      const body = await readJson(request);
      await requests.submit(body, gameTitle(body.name), addressOf(request));
      return sendJson(response, 201, {});
    }
    const review = pathname.match(/^\/api\/review\/(\w+)$/)?.[1];
    if (request.method === 'POST' && review && Object.hasOwn(reviewActions, review)) {
      return sendJson(response, 200, reviewActions[review](await readJson(request)));
    }

    if (pathname.startsWith('/api/admin/')) {
      if (!matches(request.headers['x-admin-key'], adminKey)) {
        return sendJson(response, 403, { error: 'Open the admin link to manage games.' });
      }
      const action = pathname.slice('/api/admin/'.length);
      if (request.method === 'GET' && action === 'games') return sendJson(response, 200, { games: listGames() });
      if (request.method === 'POST' && Object.hasOwn(adminActions, action)) {
        return sendJson(response, 200, adminActions[action](await readJson(request)) ?? {});
      }
    }

    return sendJson(response, 404, { error: 'Not found.' });
  }

  async function handleGame(request, response, code, path, searchParams) {
    // The pages use relative links, so a game's address has to end in a slash.
    if (!path) return redirect(response, `${code}/`);
    const room = rooms.get(code);
    if (!room) {
      if (Object.hasOwn(GAME_PAGES, path) || path === '/host') return redirect(response, `../../?missing=${code}`);
      return sendJson(response, 404, { error: "There's no game with that code." });
    }
    const { game } = room;
    const isHost = matches(request.headers['x-host-key'], room.hostKey);

    if (request.method === 'GET') {
      // Hosts once had their own page. Browsers carry the key after the # along.
      if (path === '/host') return redirect(response, './');
      if (Object.hasOwn(GAME_PAGES, path)) return sendFile(response, GAME_PAGES[path], 'text/html');
      if (path === '/qr.svg') {
        const svg = await QRCode.toString(gameUrl(room), { type: 'svg', margin: 2 });
        return send(response, 200, svg, 'image/svg+xml');
      }
      if (path === '/api/host/invite') {
        if (!isHost) return refuse(response);
        const url = hostUrl(room);
        return sendJson(response, 200, { url, svg: await QRCode.toString(url, { type: 'svg', margin: 2 }) });
      }
      if (path === '/api/events') return openStream(request, response, room, searchParams.get('player'));
      if (path === '/api/history') {
        const { name, createdAt, imported } = room;
        const events = game.events.map(({ giftId, swapId, ...event }) => event);
        return sendJson(response, 200, { name, createdAt, imported, finishedAt: game.finishedAt, events });
      }
    }

    if (request.method === 'POST') {
      if (path === '/api/join') {
        const { name } = await readJson(request);
        const { id } = game.join(name);
        changed(room);
        return sendJson(response, 201, { id });
      }
      const move = path.match(/^\/api\/turn\/(\w+)$/)?.[1];
      if (move && Object.hasOwn(turnActions, move)) {
        const body = await readJson(request);
        checkTurn(game, body);
        if (!isHost && (!game.current || body.player !== game.current.id)) {
          return sendJson(response, 403, { error: "It isn't your turn." });
        }
        turnActions[move](game, body);
        changed(room);
        return sendJson(response, 200, {});
      }
      const action = path.match(/^\/api\/host\/(\w+)$/)?.[1];
      if (action && Object.hasOwn(hostActions, action)) {
        if (!isHost) return refuse(response);
        hostActions[action](game, await readJson(request));
        changed(room);
        return sendJson(response, 200, {});
      }
    }

    return sendJson(response, 404, { error: 'Not found.' });
  }

  function refuse(response) {
    return sendJson(response, 403, { error: 'Only hosts can do that. Ask a host to invite you.' });
  }

  function openStream(request, response, room, playerId) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    response.write(`retry: 2000\n${messageFor(room, playerId)}`);
    const heartbeat = setInterval(() => response.write(': still here\n\n'), HEARTBEAT_MS);
    room.screens.set(response, playerId);
    request.on('close', () => {
      clearInterval(heartbeat);
      room.screens.delete(response);
    });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (error instanceof GameError) return sendJson(response, error.status ?? 400, { error: error.message });
      console.error(error);
      if (response.headersSent) return response.end();
      return sendJson(response, 500, { error: 'Something went wrong. Try again.' });
    });
  });

  return { server, adminKey, listGames };
}

/** Who a request came from. A proxy adds the address it saw to the end of the list. */
const addressOf = ({ headers, socket }) =>
  headers['x-forwarded-for']?.split(',').at(-1).trim() || socket.remoteAddress;

const newKey = () => randomBytes(9).toString('base64url');

function matches(given, expected) {
  const [a, b] = [Buffer.from(String(given ?? '')), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}

async function sendFile(response, file, type) {
  const body = await readFile(fileURLToPath(new URL(file, PUBLIC_DIR)));
  return send(response, 200, body, `${type}; charset=utf-8`);
}

function redirect(response, location) {
  response.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  response.end();
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new GameError('That request is too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (body && typeof body === 'object') return body;
  } catch {
    // Reported below, same as valid JSON of the wrong shape.
  }
  throw new GameError("That request wasn't understood.");
}

function send(response, status, body, type) {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  response.end(body);
}

function sendJson(response, status, value) {
  send(response, status, JSON.stringify(value), 'application/json');
}
