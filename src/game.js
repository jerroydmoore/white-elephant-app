import { randomInt, randomUUID } from 'node:crypto';

export const DECK_SIZE = 52;
export const MAX_NAME_LENGTH = 24;
export const MAX_GIFT_LENGTH = 40;
export const MAX_BREAK_MINUTES = 60;

/** What a game uses unless its creator chose otherwise. Games saved before there was a choice use these too. */
export const DEFAULT_RULES = {
  maxSteals: 2, // how many times a gift can be stolen before it's locked
  maxPlayers: null, // null for no limit
  breakAfter: 20, // a break every this many turns, or null for none
  breakMinutes: 10,
};

const TURNS = ['open', 'steal', 'keep'];
const MOVES = ['start', ...TURNS]; // each can be undone
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS = ['clubs', 'diamonds', 'hearts', 'spades'];

/** An error whose message is safe and useful to show to the person playing. */
export class GameError extends Error {}

/**
 * A card is stored as one integer, its position in the turn order.
 * Aces go first and kings last; equal ranks go clubs, diamonds, hearts, spades.
 * Positions past 51 belong to a second (third, ...) deck, played after the first.
 */
export function cardAt(position) {
  const inDeck = position % DECK_SIZE;
  return {
    position,
    rank: RANKS[Math.floor(inDeck / SUITS.length)],
    suit: SUITS[inDeck % SUITS.length],
    deck: Math.floor(position / DECK_SIZE) + 1,
  };
}

/** "once", "twice", "3 times" */
const times = (count) => ['once', 'twice'][count - 1] ?? `${count} times`;

/** Checks the rules someone chose for a new game, filling in any they left out. */
export function chooseRules(chosen) {
  const rules = { ...DEFAULT_RULES };
  for (const key of Object.keys(rules)) if (chosen?.[key] !== undefined) rules[key] = chosen[key];
  const check = (key, least, most, what) => {
    if (!Number.isInteger(rules[key]) || rules[key] < least || rules[key] > most) {
      throw new GameError(`${what} has to be a whole number from ${least} to ${most}.`);
    }
  };
  check('maxSteals', 1, 10, 'The number of steals');
  if (rules.maxPlayers !== null) check('maxPlayers', 2, 500, 'The player limit');
  if (rules.breakAfter !== null) check('breakAfter', 1, 500, 'The number of turns between breaks');
  check('breakMinutes', 1, MAX_BREAK_MINUTES, 'The length of a break in minutes');
  return rules;
}

function giftName(rawName) {
  const name = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim() : '';
  if (!name) throw new GameError('Say what the gift is.');
  if ([...name].length > MAX_GIFT_LENGTH) {
    throw new GameError(`Keep the gift to ${MAX_GIFT_LENGTH} characters or fewer.`);
  }
  return name;
}

/**
 * phase:   'lobby' | 'playing' | 'finished'
 * turn:    position of the card being played (or last played once finished);
 *          null in the lobby. Every new card is drawn from after this point, so
 *          someone who arrives mid-game always still gets a turn.
 * robbed:  { id, by, gift, giftId } when somebody's gift was just stolen. They go
 *          again straight away, before the order moves on to the next card, but
 *          can't take that same gift straight back.
 * final:   null, then 'now' during the final steals, then 'done'. Whoever went
 *          first starts them. Each one is a swap, so everybody still has a gift,
 *          and the person robbed (see above) chooses next. Keeping a gift ends it.
 * gifts:   { id, name, holderId, steals }, in the order they were opened.
 * history: what back() returns to, one entry per start, open, steal or keep.
 * events:  the story of the game, oldest first: { type, at, player, ... }. Moves that
 *          were undone are taken out again. `at` is null when the time isn't known.
 * rules:   see DEFAULT_RULES. Chosen when the game is created.
 * breakEndsAt: when the break ends, or ended. Nobody can take a turn before then.
 * archived: a finished game that can't be undone or changed, apart from fixing typos.
 */
export class Game {
  constructor(saved = {}, random = randomInt, now = Date.now) {
    this.rules = { ...DEFAULT_RULES, ...saved.rules };
    this.phase = saved.phase ?? 'lobby';
    this.turn = saved.turn ?? null;
    this.robbed = saved.robbed ?? null;
    this.final = saved.final ?? null;
    this.gifts = saved.gifts ?? [];
    this.players = saved.players ?? [];
    this.history = saved.history ?? [];
    this.events = saved.events ?? [];
    this.finishedAt = saved.finishedAt ?? null;
    this.breakEndsAt = saved.breakEndsAt ?? null;
    this.archived = saved.archived ?? false;
    this.random = random;
    this.now = now;
  }

  toJSON() {
    const { rules, phase, turn, robbed, final, gifts, players, history, events, finishedAt, breakEndsAt, archived } = this;
    return { rules, phase, turn, robbed, final, gifts, players, history, events, finishedAt, breakEndsAt, archived };
  }

  get current() {
    if (this.phase !== 'playing') return null;
    if (this.final === 'now' && !this.robbed) return this.#first();
    const isCurrent = this.robbed
      ? (p) => p.id === this.robbed.id
      : (p) => p.position === this.turn;
    return this.players.find(isCurrent) ?? null;
  }

  /** Milliseconds until the break ends, or null when there's no break. */
  get breakLeft() {
    const left = this.phase === 'playing' && this.breakEndsAt !== null ? this.breakEndsAt - this.now() : 0;
    return left > 0 ? left : null;
  }

  /** Why nobody else can join, or null if they can. */
  get closed() {
    if (this.phase === 'finished') return 'The game is over, so nobody else can join.';
    if (this.final === 'now' && this.robbed) return 'The final steals have started, so nobody else can join.';
    const { maxPlayers } = this.rules;
    if (maxPlayers !== null && this.players.length >= maxPlayers) return `This game is full, with ${this.players.length} players.`;
    return null;
  }

  /**
   * What every screen sees. The order is a secret, so this must never hint at
   * it beyond who is up next: names are alphabetical, and the only card shown is
   * the current one. Player ids stay out too, since an id unlocks that player's
   * own card and lets them take their turn.
   */
  view() {
    const { current } = this;
    const nameOf = (id) => this.players.find((p) => p.id === id)?.name;
    const stats = this.#stats();
    return {
      stats,
      rules: this.rules,
      phase: this.phase,
      next: current ? this.#upcoming()?.name ?? null : null,
      final: this.final === 'now',
      finalNext: this.#finalIsNext() ? this.#first().name : null,
      current: current ? { name: current.name, card: cardAt(current.position) } : null,
      robbed: this.robbed && { by: this.robbed.by, gift: this.robbed.gift },
      breakLeft: this.breakLeft,
      closed: this.closed,
      canGoBack: this.history.length > 0 || this.#canReopen(),
      gifts: this.gifts.map((gift) => ({
        id: gift.id,
        name: gift.name,
        holder: nameOf(gift.holderId),
        // Only told once the game is over.
        ...(stats && this.#countsFor(nameOf(gift.holderId))),
        steals: gift.steals,
        locked: gift.steals >= this.rules.maxSteals, // for good
        canSteal: Boolean(current) && !this.#whyNotSteal(gift), // by whoever is up now
      })),
      players: [...this.players]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((player) => ({
          name: player.name,
          current: player === current,
          done: this.#isDone(player),
        })),
    };
  }

  /** What only this player may see: their card, gift, and how many people go before them. */
  viewFor(id) {
    const me = this.players.find((p) => p.id === id);
    if (!me) return null;
    const before = this.players.filter((p) => p.position < me.position);
    const done = this.#isDone(me);
    let ahead = before.length;
    if (this.phase !== 'lobby') {
      // Whoever is up now, plus everyone still to come before this player.
      ahead = done || me === this.current ? 0 : 1 + before.filter((p) => p.position > this.turn).length;
    }
    return {
      name: me.name,
      card: cardAt(me.position),
      gift: this.gifts.find((g) => g.holderId === id)?.name ?? null,
      done,
      ahead,
      finalSteal: this.phase === 'playing' && !this.final && this.players.length > 1 && me === this.#first(),
    };
  }

  join(rawName) {
    const { closed } = this;
    if (closed) throw new GameError(closed);
    const name = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim() : '';
    if (!name) throw new GameError('Enter your name to draw a card.');
    if ([...name].length > MAX_NAME_LENGTH) {
      throw new GameError(`Keep your name to ${MAX_NAME_LENGTH} characters or fewer.`);
    }
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new GameError(`There's already a ${name} here. Try adding a last initial.`);
    }

    const player = { id: randomUUID(), name, position: this.#draw() };
    this.players.push(player);
    this.#log('join', { player: name });

    // The first person hasn't made their final choice yet, so the newcomer goes before it.
    if (this.final === 'now') {
      this.final = null;
      this.turn = player.position;
    }
    return player;
  }

  start() {
    if (this.phase !== 'lobby') throw new GameError('The game has already started.');
    if (!this.players.length) throw new GameError('Wait for at least one person to join.');
    this.#remember();
    this.phase = 'playing';
    this.turn = this.#ordered()[0].position;
    this.#log('start');
  }

  /** The current player unwraps a new gift, which ends their turn. */
  open(rawName) {
    const player = this.#requireCurrent();
    if (this.final === 'now') throw new GameError('The final steal is a swap, so there are no new gifts to open.');
    const name = giftName(rawName);
    this.#remember();
    const gift = { id: randomUUID(), name, holderId: player.id, steals: 0 };
    this.gifts.push(gift);
    this.#log('open', { player: player.name, gift: name, giftId: gift.id });
    this.#advance();
    this.#maybeBreak();
  }

  /**
   * The current player takes someone's gift, and that person goes next. In the final
   * steals it's a swap, so the other person gets the thief's gift. The game is over
   * once there's nothing left that they could take.
   */
  steal(giftId) {
    const player = this.#requireCurrent();
    const gift = this.gifts.find((g) => g.id === giftId);
    if (!gift) throw new GameError('Choose a gift to steal.');
    const problem = this.#whyNotSteal(gift);
    if (problem) throw new GameError(problem);
    this.#remember();
    const given = this.final === 'now' ? this.gifts.find((g) => g.holderId === player.id) : null;
    this.#log('steal', {
      player: player.name,
      from: this.players.find((p) => p.id === gift.holderId)?.name,
      gift: gift.name,
      giftId: gift.id,
      ...(given && { swap: given.name, swapId: given.id }),
    });
    if (this.final === 'now') {
      if (given) given.holderId = gift.holderId;
    }
    this.robbed = { id: gift.holderId, by: player.name, gift: gift.name, giftId: gift.id };
    gift.holderId = player.id;
    gift.steals += 1;
    if (this.final === 'now' && !this.#anyToSteal()) this.#finish();
    this.#maybeBreak();
  }

  /** Set how long is left of the break, in minutes. Zero ends it. */
  changeBreak(minutes) {
    if (this.breakLeft === null) throw new GameError('The break is already over.');
    if (typeof minutes !== 'number' || !(minutes >= 0 && minutes <= MAX_BREAK_MINUTES)) {
      throw new GameError(`Choose up to ${MAX_BREAK_MINUTES} minutes.`);
    }
    this.breakEndsAt = this.now() + minutes * 60_000;
  }

  /** Whoever is up in the final steals sticks with their gift, which ends the game. */
  keep() {
    const player = this.#requireCurrent();
    if (this.final !== 'now') throw new GameError('Open a new gift or steal one.');
    this.#remember();
    const gift = this.gifts.find((g) => g.holderId === player.id);
    this.#log('keep', { player: player.name, gift: gift?.name, giftId: gift?.id });
    this.#finish();
  }

  /**
   * Undo the last start, open, steal or keep. A finished game can always be undone:
   * if removing someone cleared the history, it returns to the first person's final steal.
   */
  back() {
    if (!this.history.length && this.#canReopen()) {
      this.phase = 'playing';
      this.final = 'now';
      this.finishedAt = null;
      this.#unlogMove(['keep']);
      return;
    }
    const previous = this.history.pop();
    if (previous) this.breakEndsAt = null; // taking the turn again starts a new break
    if (!previous) throw new GameError("There's nothing to go back to.");
    Object.assign(this, previous);
    this.finishedAt = null;
    this.#unlogMove(MOVES);
  }

  /** Fix a typo. The undo steps are corrected too, so back() can't bring it back. */
  rename(giftId, rawName) {
    const name = giftName(rawName);
    if (!this.gifts.some((g) => g.id === giftId)) throw new GameError('That gift is no longer in the game.');
    for (const step of [this, ...this.history]) {
      for (const gift of step.gifts) if (gift.id === giftId) gift.name = name;
      if (step.robbed?.giftId === giftId) step.robbed = { ...step.robbed, gift: name };
    }
    for (const event of this.events) {
      if (event.giftId === giftId) event.gift = name;
      if (event.swapId === giftId) event.swap = name;
    }
  }

  /** By name, which is unique, because ids are private to each player. */
  remove(name) {
    const player = this.players.find((p) => p.name === name);
    if (!player) throw new GameError('That person has already been removed.');
    if (this.archived) throw new GameError("This game is archived, so people can't be removed.");
    this.#log('remove', { player: name, gift: this.gifts.find((g) => g.holderId === player.id)?.name });
    if (player === this.current) {
      if (this.final !== 'now') this.#advance();
      else if (this.robbed) this.#finish();
      // Otherwise the final choice passes to whoever went next.
    }
    this.players = this.players.filter((p) => p !== player);
    this.gifts = this.gifts.filter((g) => g.holderId !== player.id);
    if (this.final === 'now' && !this.#anyToSteal()) this.#finish();
    // Earlier turns may involve this person, so they can't be returned to.
    this.history = [];
  }

  /** Close a finished game for good, dropping the undo steps, which are most of its size. */
  archive() {
    if (this.phase !== 'finished') throw new GameError("The game isn't over yet.");
    this.history = [];
    this.archived = true;
  }

  /** Why the current player can't steal this gift, or null if they can. */
  #whyNotSteal(gift) {
    const { name, id } = this.current;
    if (gift.steals >= this.rules.maxSteals) return `${gift.name} has been stolen ${times(gift.steals)}, so it stays put.`;
    if (gift.holderId === id) return `${name} already has that gift.`;
    if (gift.id === this.robbed?.giftId) return `${name} just lost that gift, so they can't steal it straight back.`;
    return null;
  }

  #log(type, details = {}) {
    this.events.push({ type, at: this.now(), ...details });
  }

  /** Drop the latest move if it's one of these. Joins and removals since then still happened. */
  #unlogMove(types) {
    const last = this.events.map((e) => MOVES.includes(e.type)).lastIndexOf(true);
    if (types.includes(this.events[last]?.type)) this.events.splice(last, 1);
  }

  #requireCurrent() {
    const { current } = this;
    if (!current) throw new GameError("The game isn't being played right now.");
    if (this.breakLeft !== null) throw new GameError("It's break time. Wait for the timer, or ask a host to skip it.");
    return current;
  }

  #remember() {
    const { phase, turn, robbed, final, gifts } = this;
    this.history.push({ phase, turn, robbed, final, gifts: gifts.map((g) => ({ ...g })) });
  }

  /** A break every so many turns, but not in a game that's about to finish. */
  #maybeBreak() {
    const { breakAfter, breakMinutes } = this.rules;
    const turns = this.events.filter(({ type }) => TURNS.includes(type)).length;
    if (breakAfter === null || turns % breakAfter !== 0 || this.phase !== 'playing' || this.final) return;
    this.breakEndsAt = this.now() + breakMinutes * 60_000;
  }

  #advance() {
    this.robbed = null;
    const upcoming = this.#upcoming();
    if (upcoming) {
      this.turn = upcoming.position;
      return;
    }
    this.final = 'now';
    if (this.#anyToSteal()) return;
    this.#finish();
  }

  #finish() {
    this.phase = 'finished';
    this.robbed = null;
    this.final = 'done';
    this.finishedAt = this.now();
  }

  /** How often someone stole and was robbed, leaving out anybody removed earlier with the same name. */
  #countsFor(name) {
    const joined = this.events.findLastIndex((e) => e.type === 'join' && e.player === name);
    const steals = this.events.slice(joined + 1).filter((e) => e.type === 'steal');
    return {
      holderSteals: steals.filter((e) => e.player === name).length,
      holderRobbed: steals.filter((e) => e.from === name).length,
    };
  }

  /** A summary for when the game is over, or null before then. */
  #stats() {
    if (this.phase !== 'finished') return null;
    const counts = this.players.map(({ name }) => ({ name, ...this.#countsFor(name) }));
    const top = (key) => {
      const count = Math.max(0, ...counts.map((c) => c[key]));
      return count ? { count, names: counts.filter((c) => c[key] === count).map((c) => c.name).sort() } : null;
    };
    const startedAt = this.events.find((e) => e.type === 'start')?.at;
    return {
      players: this.players.length,
      stealers: top('holderSteals'),
      victims: top('holderRobbed'),
      duration: startedAt && this.finishedAt ? this.finishedAt - startedAt : null, // in ms; imported games have no times
    };
  }

  #canReopen() {
    return this.phase === 'finished' && !this.archived && this.players.length > 0;
  }

  #anyToSteal() {
    return Boolean(this.current) && this.gifts.some((g) => !this.#whyNotSteal(g));
  }

  /** Whether the final steal comes straight after the current turn. */
  #finalIsNext() {
    return this.phase === 'playing' && !this.final && !this.#upcoming() && this.players.length > 1;
  }

  /** Whoever went first. Latecomers always land later, so this never changes hands. */
  #first() {
    return this.#ordered()[0] ?? null;
  }

  #isDone(player) {
    if (this.phase === 'lobby') return false;
    return player.position <= this.turn && player !== this.current;
  }

  #ordered() {
    return [...this.players].sort((a, b) => a.position - b.position);
  }

  #upcoming() {
    return this.#ordered().find((p) => p.position > this.turn);
  }

  #draw() {
    const taken = new Set(this.players.map((p) => p.position));
    const first = this.turn === null ? 0 : this.turn + 1;
    // Finish the deck in play before opening another one.
    for (let deck = Math.floor(first / DECK_SIZE); ; deck += 1) {
      const available = [];
      for (let i = 0; i < DECK_SIZE; i += 1) {
        const position = deck * DECK_SIZE + i;
        if (position >= first && !taken.has(position)) available.push(position);
      }
      if (available.length) return available[this.random(available.length)];
    }
  }
}
