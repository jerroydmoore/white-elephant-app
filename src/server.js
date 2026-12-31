import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { Game, GameError } from './game.js';

const PUBLIC_DIR = new URL('../public/', import.meta.url);
const PAGES = {
  '/': ['join.html', 'text/html'],
  // Hosts play too, so they get the player page; host.js adds the controls.
  '/host': ['join.html', 'text/html'],
  '/spectate': ['spectate.html', 'text/html'],
  '/join.js': ['join.js', 'text/javascript'],
  '/turn.js': ['turn.js', 'text/javascript'],
  '/host.js': ['host.js', 'text/javascript'],
  '/spectate.js': ['spectate.js', 'text/javascript'],
  '/common.js': ['common.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
const MAX_BODY_BYTES = 4096;
const HEARTBEAT_MS = 20_000;

/**
 * @param store    { load, save }, see store.js
 * @param joinUrl  () => string, the address guests should open
 */
export function createApp({ store, joinUrl }) {
  const saved = store.load();
  const game = new Game(saved.game);
  const hostKey = saved.hostKey ?? randomBytes(9).toString('base64url');
  const screens = new Map(); // open response -> the player id it belongs to, if any

  const save = () => store.save({ hostKey, game });
  save();

  const messageFor = (playerId) => {
    const state = { ...game.view(), me: game.viewFor(playerId), joinUrl: joinUrl() };
    return `data: ${JSON.stringify(state)}\n\n`;
  };
  const broadcast = () => {
    for (const [screen, playerId] of screens) screen.write(messageFor(playerId));
  };
  const changed = () => {
    save();
    broadcast();
  };

  const isHost = (request) => {
    const given = Buffer.from(String(request.headers['x-host-key'] ?? ''));
    const expected = Buffer.from(hostKey);
    return given.length === expected.length && timingSafeEqual(given, expected);
  };

  // Hosts and the current player can all act at once. Each says whose turn they
  // were looking at, so the second press can't skip somebody.
  const checkTurn = ({ current = null, final = false }) => {
    const now = game.view();
    if (current !== (now.current?.name ?? null) || final !== now.final) {
      throw new GameError('The turn just changed, so nothing was done. Check who is up now.');
    }
  };

  const hostActions = {
    start: () => game.start(),
    back: (body) => {
      checkTurn(body);
      game.back();
    },
    reset: () => game.reset(),
    remove: ({ name }) => game.remove(name),
    rename: ({ giftId, name }) => game.rename(giftId, name),
  };

  // The current player can take these from their own phone, and so can any host.
  const turnActions = {
    open: ({ gift }) => game.open(gift),
    steal: ({ giftId }) => game.steal(giftId),
    keep: () => game.keep(),
  };

  async function handle(request, response) {
    const { pathname, searchParams } = new URL(request.url, 'http://localhost');

    if (request.method === 'GET') {
      if (PAGES[pathname]) {
        const [file, type] = PAGES[pathname];
        const body = await readFile(fileURLToPath(new URL(file, PUBLIC_DIR)));
        return send(response, 200, body, `${type}; charset=utf-8`);
      }
      if (pathname === '/qr.svg') {
        const svg = await QRCode.toString(joinUrl(), { type: 'svg', margin: 2 });
        return send(response, 200, svg, 'image/svg+xml');
      }
      if (pathname === '/api/host/invite') {
        if (!isHost(request)) return refuse(response);
        const url = `${joinUrl()}/host#${hostKey}`;
        return sendJson(response, 200, { url, svg: await QRCode.toString(url, { type: 'svg', margin: 2 }) });
      }
      if (pathname === '/api/events') return openStream(request, response, searchParams.get('player'));
    }

    if (request.method === 'POST') {
      if (pathname === '/api/join') {
        const { name } = await readJson(request);
        const { id } = game.join(name);
        changed();
        return sendJson(response, 201, { id });
      }
      const move = pathname.match(/^\/api\/turn\/(\w+)$/)?.[1];
      if (move && Object.hasOwn(turnActions, move)) {
        const body = await readJson(request);
        checkTurn(body);
        if (!isHost(request) && (!game.current || body.player !== game.current.id)) {
          return sendJson(response, 403, { error: "It isn't your turn." });
        }
        turnActions[move](body);
        changed();
        return sendJson(response, 200, {});
      }
      const action = pathname.match(/^\/api\/host\/(\w+)$/)?.[1];
      if (action && Object.hasOwn(hostActions, action)) {
        if (!isHost(request)) return refuse(response);
        hostActions[action](await readJson(request));
        changed();
        return sendJson(response, 200, {});
      }
    }

    return sendJson(response, 404, { error: 'Not found.' });
  }

  function refuse(response) {
    return sendJson(response, 403, { error: 'Only hosts can do that. Ask a host to invite you.' });
  }

  function openStream(request, response, playerId) {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    response.write(`retry: 2000\n${messageFor(playerId)}`);
    const heartbeat = setInterval(() => response.write(': still here\n\n'), HEARTBEAT_MS);
    screens.set(response, playerId);
    request.on('close', () => {
      clearInterval(heartbeat);
      screens.delete(response);
    });
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      if (error instanceof GameError) return sendJson(response, 400, { error: error.message });
      console.error(error);
      if (response.headersSent) return response.end();
      return sendJson(response, 500, { error: 'Something went wrong. Try again.' });
    });
  });

  return { server, hostKey };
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
