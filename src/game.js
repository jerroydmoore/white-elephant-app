import { randomInt, randomUUID } from 'node:crypto';

export const DECK_SIZE = 52;
export const MAX_NAME_LENGTH = 24;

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
 * phase: 'lobby' | 'playing' | 'finished'
 * turn:  position of the card being played (or last played once finished);
 *        null in the lobby. Every new card is drawn from after this point, so
 *        someone who arrives mid-game always still gets a turn.
 */
export class Game {
  constructor(saved = {}, random = randomInt) {
    this.phase = saved.phase ?? 'lobby';
    this.turn = saved.turn ?? null;
    this.players = saved.players ?? [];
    this.random = random;
  }

  toJSON() {
    return { phase: this.phase, turn: this.turn, players: this.players };
  }

  /**
   * What every screen sees. The order is a secret, so this must never hint at
   * it beyond who is up next: names are alphabetical, and the only card shown is
   * the current one.
   * Player ids stay out too, since an id unlocks that player's own card.
   */
  view() {
    const current = this.phase === 'playing' ? this.#at(this.turn) : undefined;
    return {
      phase: this.phase,
      next: current ? this.#upcoming()?.name ?? null : null,
      current: current ? { name: current.name, card: cardAt(current.position) } : null,
      players: [...this.players]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((player) => ({
          name: player.name,
          current: player === current,
          done: this.#isDone(player),
        })),
    };
  }

  /** What only this player may see: their card and how many people go before them. */
  viewFor(id) {
    const me = this.players.find((p) => p.id === id);
    if (!me) return null;
    return {
      name: me.name,
      card: cardAt(me.position),
      done: this.#isDone(me),
      ahead: this.players.filter((p) => p.position < me.position && !this.#isDone(p)).length,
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
    this.phase = 'playing';
    this.turn = this.#ordered()[0].position;
  }

  next() {
    if (this.phase !== 'playing') throw new GameError("The game isn't being played right now.");
    const upcoming = this.#upcoming();
    if (upcoming) this.turn = upcoming.position;
    else this.phase = 'finished';
  }

  /** Undo next(), or start() when the first person is still up. */
  back() {
    if (this.phase === 'lobby') throw new GameError("The game hasn't started yet.");
    if (this.phase === 'finished' && this.players.length) {
      this.phase = 'playing';
      this.turn = this.#ordered().at(-1).position;
      return;
    }
    const previous = this.#ordered().filter((p) => p.position < this.turn).at(-1);
    if (previous) {
      this.turn = previous.position;
    } else {
      this.phase = 'lobby';
      this.turn = null;
    }
  }

  /** By name, which is unique, because ids are private to each player. */
  remove(name) {
    const player = this.players.find((p) => p.name === name);
    if (!player) throw new GameError('That person has already been removed.');
    if (this.phase === 'playing' && player.position === this.turn) this.next();
    this.players = this.players.filter((p) => p !== player);
  }

  reset() {
    this.phase = 'lobby';
    this.turn = null;
    this.players = [];
  }

  #isDone({ position }) {
    return this.phase === 'finished' || (this.phase === 'playing' && position < this.turn);
  }

  #ordered() {
    return [...this.players].sort((a, b) => a.position - b.position);
  }

  #upcoming() {
    return this.#ordered().find((p) => p.position > this.turn);
  }

  #at(position) {
    return this.players.find((p) => p.position === position);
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
