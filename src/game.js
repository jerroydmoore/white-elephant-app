import { randomInt, randomUUID } from 'node:crypto';

export const DECK_SIZE = 52;
export const MAX_NAME_LENGTH = 24;
export const MAX_GIFT_LENGTH = 40;
export const MAX_STEALS = 2;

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

/**
 * phase:   'lobby' | 'playing' | 'finished'
 * turn:    position of the card being played (or last played once finished);
 *          null in the lobby. Every new card is drawn from after this point, so
 *          someone who arrives mid-game always still gets a turn.
 * robbed:  { id, by, gift, giftId } when somebody's gift was just stolen. They go
 *          again straight away, before the order moves on to the next card, but
 *          can't take that same gift straight back.
 * gifts:   { id, name, holderId, steals }, in the order they were opened.
 * history: what back() returns to, one entry per start, open or steal.
 */
export class Game {
  constructor(saved = {}, random = randomInt) {
    this.phase = saved.phase ?? 'lobby';
    this.turn = saved.turn ?? null;
    this.robbed = saved.robbed ?? null;
    this.gifts = saved.gifts ?? [];
    this.players = saved.players ?? [];
    this.history = saved.history ?? [];
    this.random = random;
  }

  toJSON() {
    const { phase, turn, robbed, gifts, players, history } = this;
    return { phase, turn, robbed, gifts, players, history };
  }

  get current() {
    if (this.phase !== 'playing') return null;
    const isCurrent = this.robbed
      ? (p) => p.id === this.robbed.id
      : (p) => p.position === this.turn;
    return this.players.find(isCurrent) ?? null;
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
    return {
      phase: this.phase,
      next: current ? this.#upcoming()?.name ?? null : null,
      current: current ? { name: current.name, card: cardAt(current.position) } : null,
      robbed: this.robbed && { by: this.robbed.by, gift: this.robbed.gift },
      canGoBack: this.history.length > 0,
      gifts: this.gifts.map((gift) => ({
        id: gift.id,
        name: gift.name,
        holder: nameOf(gift.holderId),
        steals: gift.steals,
        locked: gift.steals >= MAX_STEALS, // for good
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
    };
  }

  join(rawName) {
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

    // Everyone else has gone, so the newcomer is up straight away.
    if (this.phase === 'finished') {
      this.phase = 'playing';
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
  }

  /** The current player unwraps a new gift, which ends their turn. */
  open(rawName) {
    const player = this.#requireCurrent();
    const name = typeof rawName === 'string' ? rawName.replace(/\s+/g, ' ').trim() : '';
    if (!name) throw new GameError('Say what the gift is.');
    if ([...name].length > MAX_GIFT_LENGTH) {
      throw new GameError(`Keep the gift to ${MAX_GIFT_LENGTH} characters or fewer.`);
    }
    this.#remember();
    this.gifts.push({ id: randomUUID(), name, holderId: player.id, steals: 0 });
    this.#advance();
  }

  /** The current player takes someone's gift, and that person goes next. */
  steal(giftId) {
    const player = this.#requireCurrent();
    const gift = this.gifts.find((g) => g.id === giftId);
    if (!gift) throw new GameError('Choose a gift to steal.');
    const problem = this.#whyNotSteal(gift);
    if (problem) throw new GameError(problem);
    this.#remember();
    this.robbed = { id: gift.holderId, by: player.name, gift: gift.name, giftId: gift.id };
    gift.holderId = player.id;
    gift.steals += 1;
  }

  /** Undo the last start, open or steal. */
  back() {
    const previous = this.history.pop();
    if (!previous) throw new GameError("There's nothing to go back to.");
    Object.assign(this, previous);
  }

  /** By name, which is unique, because ids are private to each player. */
  remove(name) {
    const player = this.players.find((p) => p.name === name);
    if (!player) throw new GameError('That person has already been removed.');
    if (player === this.current) this.#advance();
    this.players = this.players.filter((p) => p !== player);
    this.gifts = this.gifts.filter((g) => g.holderId !== player.id);
    // Earlier turns may involve this person, so they can't be returned to.
    this.history = [];
  }

  reset() {
    Object.assign(this, new Game({}, this.random));
  }

  /** Why the current player can't steal this gift, or null if they can. */
  #whyNotSteal(gift) {
    const { name, id } = this.current;
    if (gift.steals >= MAX_STEALS) return `${gift.name} has been stolen twice, so it stays put.`;
    if (gift.holderId === id) return `${name} already has that gift.`;
    if (gift.id === this.robbed?.giftId) return `${name} just lost that gift, so they can't steal it straight back.`;
    return null;
  }

  #requireCurrent() {
    const { current } = this;
    if (!current) throw new GameError("The game isn't being played right now.");
    return current;
  }

  #remember() {
    const { phase, turn, robbed, gifts } = this;
    this.history.push({ phase, turn, robbed, gifts: gifts.map((g) => ({ ...g })) });
  }

  #advance() {
    this.robbed = null;
    const upcoming = this.#upcoming();
    if (upcoming) this.turn = upcoming.position;
    else this.phase = 'finished';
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
