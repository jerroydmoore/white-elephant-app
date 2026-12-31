import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { GameError, chooseRules } from './game.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const LINK_LASTS_MS = 30 * DAY_MS;
const MAX_EMAIL_LENGTH = 100;
const MAX_NOTE_LENGTH = 300;
const MAX_URL_LENGTH = 1800; // a Discord message holds 2000 characters

/** Requests allowed in a day. The total stops anybody flooding the reviewers from many places. */
export const DEFAULT_LIMITS = { perNetwork: 1, total: 25 };

/** The limits from the settings, using the default for any that's missing or isn't a whole number above zero. */
export function readLimits({ REQUESTS_PER_NETWORK, REQUESTS_TOTAL }) {
  const read = (name, value, fallback) => {
    if (!value?.trim()) return fallback;
    if (/^[1-9]\d{0,5}$/.test(value.trim())) return Number(value);
    console.warn(`${name} has to be a whole number above zero, so it's ${fallback} for now.`);
    return fallback;
  };
  return {
    perNetwork: read('REQUESTS_PER_NETWORK', REQUESTS_PER_NETWORK, DEFAULT_LIMITS.perNetwork),
    total: read('REQUESTS_TOTAL', REQUESTS_TOTAL, DEFAULT_LIMITS.total),
  };
}

/**
 * Requests to host a game. Nothing is stored: the whole request travels in the review
 * link, signed so that only links made here work. Whoever has the link can approve that
 * one request, so it goes to the reviewers and never back to the person asking.
 *
 * @param secret    signs the links; changing it cancels the ones already sent
 * @param notify    tells the reviewers: async ({ name, email, note, url }) => {}
 * @param reviewUrl () => string, the review page's address
 * @param limits    see DEFAULT_LIMITS
 */
export function hostRequests({ secret, notify, reviewUrl, limits = DEFAULT_LIMITS, now = Date.now }) {
  const key = createHmac('sha256', secret).update('white elephant host requests').digest();
  const sign = (data) => createHmac('sha256', key).update(data).digest();
  let accepted = []; // { from, at } for the last day, in memory only

  return {
    /** Checks a request and sends it to the reviewers. `address` is who it came from. */
    async submit({ email, note, rules }, name, address) {
      const request = {
        id: randomBytes(9).toString('base64url'),
        at: now(),
        name,
        email: readEmail(email),
        note: readNote(note),
        rules: requestedRules(rules),
      };
      const url = `${reviewUrl()}#${seal(request)}`;
      if (url.length > MAX_URL_LENGTH) throw new GameError('Your note is too long. Please shorten it.');

      accepted = accepted.filter(({ at }) => now() - at < DAY_MS);
      const from = networkOf(address);
      if (accepted.filter((other) => other.from === from).length >= limits.perNetwork) {
        throw tooMany("You've reached today's limit for requests. Please try again tomorrow.");
      }
      if (accepted.length >= limits.total) throw tooMany('There have been a lot of requests today. Please try again tomorrow.');
      // Counted before sending, so pressing twice can't send two.
      const entry = { from, at: now() };
      accepted.push(entry);
      try {
        await notify({ ...request, url });
      } catch (error) {
        accepted = accepted.filter((other) => other !== entry);
        console.error(error.message);
        throw new GameError("Your request couldn't be sent. Please try again later.");
      }
    },

    /** The request inside a review link. */
    open(token) {
      const [data = '', signature = ''] = String(token ?? '').split('.');
      const [given, expected] = [Buffer.from(signature, 'base64url'), sign(data)];
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
        throw new GameError("This review link isn't valid. Check that you opened all of it.");
      }
      const request = JSON.parse(inflateRawSync(Buffer.from(data, 'base64url')).toString('utf8'));
      if (now() - request.at > LINK_LASTS_MS) throw new GameError('This request is more than 30 days old, so its link has expired.');
      return request;
    },
  };

  function seal(request) {
    const data = deflateRawSync(JSON.stringify(request)).toString('base64url');
    return `${data}.${sign(data).toString('base64url')}`;
  }
}

/** The rules for somebody else's game, which has to have a player limit. */
export function requestedRules(raw) {
  const rules = chooseRules(raw);
  if (rules.maxPlayers === null) throw new GameError('Choose a player limit.');
  return rules;
}

function readEmail(raw) {
  const email = typeof raw === 'string' ? raw.trim() : '';
  if (email.length > MAX_EMAIL_LENGTH || !/^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/.test(email)) {
    throw new GameError('Enter your email address, so we can send your invite.');
  }
  return email;
}

function readNote(raw) {
  const note = typeof raw === 'string' ? raw.replace(/\r\n?/g, '\n').trim() : '';
  if ([...note].length > MAX_NOTE_LENGTH) throw new GameError(`Keep your note to ${MAX_NOTE_LENGTH} characters or fewer.`);
  return note;
}

const tooMany = (message) => Object.assign(new GameError(message), { status: 429 });

/** One home can have countless IPv6 addresses, so those count by network (the first four groups). */
export function networkOf(address = '') {
  if (!address.includes(':') || address.includes('.')) return address.replace(/^.*:/, '');
  const [start, end] = address.split('::');
  const groups = start ? start.split(':') : [];
  const last = end ? end.split(':') : [];
  if (end !== undefined) while (groups.length + last.length < 8) groups.push('0');
  return [...groups, ...last].slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}
