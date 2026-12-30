import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Game, GameError, cardAt } from '../src/game.js';

const current = (game) => game.view().current?.name;
/** A game with known cards, e.g. { Ana: 0, Ben: 10 }. */
const withCards = (cards, rest = {}) =>
  new Game({
    ...rest,
    players: Object.entries(cards).map(([name, position]) => ({ id: name, name, position })),
  });

test('cards run ace to king, then by suit, then on to the next deck', () => {
  assert.deepEqual(cardAt(0), { position: 0, rank: 'A', suit: 'clubs', deck: 1 });
  assert.deepEqual(cardAt(5), { position: 5, rank: '2', suit: 'diamonds', deck: 1 });
  assert.deepEqual(cardAt(51), { position: 51, rank: 'K', suit: 'spades', deck: 1 });
  assert.deepEqual(cardAt(52), { position: 52, rank: 'A', suit: 'clubs', deck: 2 });
});

test('the order follows the cards, not when people joined', () => {
  const game = withCards({ Ana: 30, Ben: 2, Cy: 11 });
  game.start();
  const played = [];
  while (game.phase === 'playing') {
    played.push(current(game));
    game.next();
  }
  assert.deepEqual(played, ['Ben', 'Cy', 'Ana']);
});

test('the shared view gives away only the current card and who is next', () => {
  const game = withCards({ Cy: 11, Ana: 30, Ben: 2 });
  assert.deepEqual(game.view(), {
    phase: 'lobby',
    next: null,
    current: null,
    players: ['Ana', 'Ben', 'Cy'].map((name) => ({ name, current: false, done: false })),
  });
  game.start();
  game.next();
  assert.deepEqual(game.view(), {
    phase: 'playing',
    next: 'Ana',
    current: { name: 'Cy', card: cardAt(11) },
    players: [
      { name: 'Ana', current: false, done: false },
      { name: 'Ben', current: false, done: true },
      { name: 'Cy', current: true, done: false },
    ],
  });
  game.next();
  assert.equal(game.view().next, null);
});

test('players see their own card and how many people are ahead', () => {
  const game = withCards({ Ana: 30, Ben: 2, Cy: 11 });
  const ahead = () => game.viewFor('Ana').ahead;
  assert.deepEqual(game.viewFor('Ana'), { name: 'Ana', card: cardAt(30), done: false, ahead: 2 });
  game.start();
  assert.equal(ahead(), 2);
  game.next();
  assert.equal(ahead(), 1);
  game.next();
  assert.equal(ahead(), 0);
  assert.equal(game.viewFor('Ben').done, true);
  assert.equal(game.viewFor('nobody'), null);
});

test('nobody shares a card, and a second deck opens after 52 people', () => {
  const game = new Game();
  for (let i = 0; i < 60; i += 1) game.join(`Guest ${i}`);
  const positions = game.players.map((p) => p.position);
  assert.equal(new Set(positions).size, 60);
  assert.ok(positions.slice(0, 52).every((p) => p < 52));
  assert.ok(positions.slice(52).every((p) => p >= 52 && p < 104));
});

test('names are tidied, required, limited and unique', () => {
  const game = new Game();
  assert.equal(game.join('  Mary   Ann ').name, 'Mary Ann');
  for (const bad of ['', '   ', undefined, 7, 'x'.repeat(25), 'mary ann']) {
    assert.throws(() => game.join(bad), GameError);
  }
});

test('turns move forward to the end and back to the lobby', () => {
  const game = withCards({ Ana: 3, Ben: 9 });
  game.start();
  assert.equal(current(game), 'Ana');
  game.next();
  assert.equal(current(game), 'Ben');
  game.next();
  assert.equal(game.phase, 'finished');
  game.back();
  assert.equal(current(game), 'Ben');
  game.back();
  game.back();
  assert.equal(game.phase, 'lobby');
});

test('someone who joins mid-game always lands after the current turn', () => {
  for (let i = 0; i < 200; i += 1) {
    const game = withCards({ Ana: 3, Ben: 40, Cy: 45 }, { phase: 'playing', turn: 40 });
    const late = game.join('Late');
    assert.ok(late.position > 40 && late.position < 52 && late.position !== 45);
    assert.equal(current(game), 'Ben');
  }
});

test('a latecomer gets the next deck when no later card is left', () => {
  const game = withCards({ Ana: 51 }, { phase: 'playing', turn: 51 });
  assert.ok(game.join('Late').position >= 52);
});

test('joining after the last turn puts the latecomer up', () => {
  const game = withCards({ Ana: 3 });
  game.start();
  game.next();
  game.join('Late');
  assert.equal(game.phase, 'playing');
  assert.equal(current(game), 'Late');
});

test('removing the person who is up passes the turn on', () => {
  const game = withCards({ Ana: 3, Ben: 9 });
  game.start();
  game.remove('Ana');
  assert.equal(current(game), 'Ben');
  game.remove('Ben');
  assert.equal(game.phase, 'finished');
  game.back();
  assert.equal(game.phase, 'lobby');
});

test('a saved game picks up where it left off', () => {
  const game = withCards({ Ana: 3, Ben: 9 });
  game.start();
  game.next();
  const restored = new Game(JSON.parse(JSON.stringify(game)));
  assert.deepEqual(restored.view(), game.view());
});
