import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_RULES, Game, GameError, cardAt, chooseRules } from '../src/game.js';

const current = (game) => game.view().current?.name;
/** A game with known cards, e.g. { Ana: 0, Ben: 10 }. */
const withCards = (cards, rest = {}) =>
  new Game({
    ...rest,
    players: Object.entries(cards).map(([name, position]) => ({ id: name, name, position })),
  });
const started = (cards) => {
  const game = withCards(cards);
  game.start();
  return game;
};
const steal = (game, giftName) => game.steal(game.gifts.find((g) => g.name === giftName)?.id);
const holders = (game) => Object.fromEntries(game.view().gifts.map((g) => [g.name, g.holder]));

test('cards run ace to king, then by suit, then on to the next deck', () => {
  assert.deepEqual(cardAt(0), { position: 0, rank: 'A', suit: 'clubs', deck: 1 });
  assert.deepEqual(cardAt(5), { position: 5, rank: '2', suit: 'diamonds', deck: 1 });
  assert.deepEqual(cardAt(51), { position: 51, rank: 'K', suit: 'spades', deck: 1 });
  assert.deepEqual(cardAt(52), { position: 52, rank: 'A', suit: 'clubs', deck: 2 });
});

test('the order follows the cards, not when people joined', () => {
  const game = started({ Ana: 30, Ben: 2, Cy: 11 });
  const played = [];
  while (!game.view().final) {
    played.push(current(game));
    game.open('Gift');
  }
  assert.deepEqual(played, ['Ben', 'Cy', 'Ana']);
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

test('the shared view gives away only the current card and who is next', () => {
  const game = withCards({ Cy: 11, Ana: 30, Ben: 2 });
  const players = (now, done = []) =>
    ['Ana', 'Ben', 'Cy'].map((name) => ({ name, current: name === now, done: done.includes(name) }));
  assert.deepEqual(game.view(), {
    phase: 'lobby',
    next: null,
    current: null,
    final: false,
    finalNext: null,
    robbed: null,
    breakLeft: null,
    closed: null,
    stats: null,
    rules: DEFAULT_RULES,
    canGoBack: false,
    gifts: [],
    players: players(),
  });
  game.start();
  game.open('Mug');
  const { gifts, ...rest } = game.view();
  assert.deepEqual(rest, {
    phase: 'playing',
    next: 'Ana',
    current: { name: 'Cy', card: cardAt(11) },
    final: false,
    finalNext: null,
    robbed: null,
    breakLeft: null,
    closed: null,
    stats: null,
    rules: DEFAULT_RULES,
    canGoBack: true,
    players: players('Cy', ['Ben']),
  });
  assert.deepEqual(gifts.map(({ id, ...gift }) => gift), [
    { name: 'Mug', holder: 'Ben', steals: 0, locked: false, canSteal: true },
  ]);
});

test('players see their own card, gift and how many people are ahead', () => {
  const game = withCards({ Ana: 30, Ben: 2, Cy: 11 });
  const ahead = () => game.viewFor('Ana').ahead;
  assert.deepEqual(game.viewFor('Ana'), { name: 'Ana', card: cardAt(30), gift: null, done: false, ahead: 2, finalSteal: false });
  game.start();
  assert.equal(ahead(), 2);
  game.open('Mug');
  assert.equal(ahead(), 1);
  assert.equal(game.viewFor('Ben').gift, 'Mug');
  steal(game, 'Mug'); // Ben goes again before Ana.
  assert.equal(ahead(), 1);
  assert.equal(game.viewFor('Ben').done, false);
  assert.equal(game.viewFor('Cy').done, true);
  game.open('Socks');
  assert.equal(ahead(), 0);
  assert.equal(current(game), 'Ana');
  assert.equal(game.viewFor('nobody'), null);
});

test('someone who is robbed goes next, then the order carries on', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3, Di: 4 });
  game.open('Mug');
  game.open('Socks');
  steal(game, 'Mug'); // Cy robs Ana
  assert.equal(current(game), 'Ana');
  assert.deepEqual(game.view().robbed, { by: 'Cy', gift: 'Mug' });
  steal(game, 'Socks'); // Ana robs Ben
  assert.equal(current(game), 'Ben');
  game.open('Candle');
  assert.equal(current(game), 'Di');
  assert.equal(game.view().robbed, null);
  assert.deepEqual(holders(game), { Mug: 'Cy', Socks: 'Ana', Candle: 'Ben' });
  assert.equal(game.view().finalNext, 'Ana');
  game.open('Puzzle');
  assert.equal(game.view().final, true);
});

test('a gift can only be stolen twice', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  game.open('Mug');
  steal(game, 'Mug');
  game.open('Socks');
  steal(game, 'Mug');
  assert.equal(current(game), 'Ben');
  assert.equal(game.view().gifts[0].canSteal, false);
  assert.equal(game.view().gifts[0].locked, true);
  assert.throws(() => steal(game, 'Mug'), /stolen twice/);
  assert.equal(current(game), 'Ben');
  assert.equal(game.gifts[0].steals, 2);
});

test('steals and robberies are counted per person, and only told when the game is over', () => {
  let time = 1_000;
  const game = new Game({ players: ['Ana', 'Ben', 'Cy'].map((name, position) => ({ id: name, name, position })) }, undefined, () => time);
  const counts = () => Object.fromEntries(game.view().gifts.map((g) => [g.holder, [g.holderSteals, g.holderRobbed]]));
  game.start();
  game.open('Mug');
  steal(game, 'Mug'); // Ben robs Ana
  game.open('Socks'); // Ana
  steal(game, 'Mug'); // Cy robs Ben
  steal(game, 'Socks'); // Ben robs Ana
  assert.ok(!JSON.stringify(game.view()).includes('holderSteals'));
  assert.equal(game.view().stats, null);
  game.open('Lamp'); // Ana
  time += 90 * 60_000;
  steal(game, 'Socks'); // Ana's final steal, from Ben, counts too, and leaves nothing to take
  assert.deepEqual(counts(), { Ana: [1, 2], Ben: [2, 2], Cy: [1, 0] });
  assert.deepEqual(game.view().stats, {
    players: 3,
    stealers: { count: 2, names: ['Ben'] },
    victims: { count: 2, names: ['Ana', 'Ben'] },
    duration: 90 * 60_000,
  });
  assert.deepEqual(new Game(JSON.parse(JSON.stringify(game))).view(), game.view());

  game.back(); // undo game over
  assert.equal(game.view().stats, null);
  game.keep();
  assert.deepEqual(counts(), { Ana: [0, 2], Ben: [2, 1], Cy: [1, 0] });
});

test('stats leave out what is not known', () => {
  const game = started({ Ana: 1, Ben: 2 });
  game.open('Mug');
  game.open('Socks');
  game.keep();
  game.events.find((e) => e.type === 'start').at = null; // as in imported games
  assert.deepEqual(game.view().stats, { players: 2, stealers: null, victims: null, duration: null });
});

test('someone who was just robbed cannot take the same gift straight back', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  const canSteal = (name) => game.view().gifts.find((g) => g.name === name).canSteal;
  game.open('Mug');
  game.open('Socks');
  steal(game, 'Mug'); // Cy robs Ana
  assert.equal(canSteal('Mug'), false);
  assert.equal(game.view().gifts[0].locked, false);
  assert.throws(() => steal(game, 'Mug'), /straight back/);
  steal(game, 'Socks'); // Ana robs Ben instead, and Ben may still take the Mug
  assert.equal(canSteal('Mug'), true);
  assert.equal(canSteal('Socks'), false);
  steal(game, 'Mug');
  assert.deepEqual(holders(game), { Mug: 'Ben', Socks: 'Ana' });
});

test('the first person can start a round of final steals, which are swaps', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  game.open('Mug');
  assert.equal(game.viewFor('Ana').finalSteal, true);
  assert.equal(game.viewFor('Ben').finalSteal, false);
  game.open('Socks');
  game.open('Lamp');
  assert.equal(current(game), 'Ana');
  assert.equal(game.view().final, true);
  assert.throws(() => game.open('Another'), GameError);
  assert.throws(() => steal(game, 'Mug'), GameError);

  steal(game, 'Lamp'); // Cy is robbed, gets the Mug, and chooses next
  assert.equal(current(game), 'Cy');
  assert.equal(game.view().final, true);
  assert.deepEqual(holders(game), { Mug: 'Cy', Socks: 'Ben', Lamp: 'Ana' });
  assert.throws(() => steal(game, 'Lamp'), GameError); // not straight back
  assert.throws(() => game.open('Another'), GameError);

  steal(game, 'Socks');
  assert.equal(current(game), 'Ben');
  assert.deepEqual(holders(game), { Mug: 'Ben', Socks: 'Cy', Lamp: 'Ana' });
  game.back();
  assert.equal(current(game), 'Cy');
  steal(game, 'Socks');
  game.keep();
  assert.equal(game.phase, 'finished');
  assert.deepEqual(holders(game), { Mug: 'Ben', Socks: 'Cy', Lamp: 'Ana' });
  assert.deepEqual(game.gifts.map((g) => g.steals), [0, 1, 1]);
});

test('final steals end by themselves when nothing is left to take', () => {
  const game = started({ Ana: 1, Ben: 2 });
  game.open('Mug');
  game.open('Socks');
  steal(game, 'Socks'); // Ben could only take the Socks straight back
  assert.equal(game.phase, 'finished');
  assert.equal(game.view().robbed, null);
  assert.deepEqual(holders(game), { Mug: 'Ben', Socks: 'Ana' });

  for (let i = 0; i < 200; i += 1) {
    const big = started(Object.fromEntries(Array.from({ length: 8 }, (_, n) => [`P${n}`, n])));
    for (let n = 0; n < 8; n += 1) big.open(`G${n}`);
    let steals = 0;
    while (big.phase === 'playing') {
      const options = big.view().gifts.filter((g) => g.canSteal);
      big.steal(options[Math.floor(Math.random() * options.length)].id);
      steals += 1;
      assert.equal(new Set(big.gifts.map((g) => g.holderId)).size, 8);
    }
    assert.ok(steals <= 16);
  }
});

test('the final steal can be declined, and only then', () => {
  const game = started({ Ana: 1, Ben: 2 });
  assert.throws(() => game.keep(), GameError);
  game.open('Mug');
  game.open('Socks');
  game.keep();
  assert.equal(game.phase, 'finished');
  assert.deepEqual(holders(game), { Mug: 'Ana', Socks: 'Ben' });
});

test('the final steal is skipped when nothing can be taken', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  game.open('Mug');
  steal(game, 'Mug'); // Ben robs Ana
  game.open('Socks');
  steal(game, 'Mug'); // Cy robs Ben, so the Mug is locked
  steal(game, 'Socks'); // Ben robs Ana
  game.gifts.find((g) => g.name === 'Socks').steals = 2;
  game.open('Lamp');
  assert.equal(game.phase, 'finished');
});

test('someone joining during the final steal goes before it', () => {
  const game = started({ Ana: 1, Ben: 2 });
  game.open('Mug');
  game.open('Socks');
  game.join('Late');
  assert.equal(current(game), 'Late');
  assert.equal(game.view().final, false);
  game.open('Lamp');
  assert.equal(current(game), 'Ana');
  assert.equal(game.view().final, true);
  assert.equal(game.view().closed, null);
});

test('joining closes once the final steals start, and when the game is over', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  for (const gift of ['Mug', 'Socks', 'Lamp']) game.open(gift);
  steal(game, 'Lamp');
  assert.ok(game.view().closed);
  assert.throws(() => game.join('Late'), /final steals have started/);
  game.keep();
  assert.ok(game.view().closed);
  assert.throws(() => game.join('Late'), /game is over/);
  assert.equal(game.players.length, 3);
});

test('renaming a gift fixes it everywhere, even in the undo steps', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  game.open('Cofee Mug');
  steal(game, 'Cofee Mug');
  game.open('Socks');
  const { id } = game.gifts[0];
  game.rename(id, '  Coffee   Mug ');
  assert.deepEqual(holders(game), { 'Coffee Mug': 'Ben', Socks: 'Ana' });
  game.back();
  assert.equal(game.view().robbed.gift, 'Coffee Mug');
  game.back();
  assert.deepEqual(holders(game), { 'Coffee Mug': 'Ana' });
  for (const bad of ['', undefined, 'x'.repeat(41)]) assert.throws(() => game.rename(id, bad), GameError);
  assert.throws(() => game.rename('nope', 'Lamp'), GameError);
  steal(game, 'Coffee Mug');
  game.rename(id, 'Teacup'); // while Ana is up after being robbed
  assert.equal(game.view().robbed.gift, 'Teacup');
  assert.equal(game.view().gifts[0].steals, 1);
});

test('a finished game can always be undone', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  for (const gift of ['Mug', 'Socks', 'Lamp']) game.open(gift);
  steal(game, 'Lamp');
  game.keep();
  game.back(); // to Cy, who was choosing
  assert.equal(current(game), 'Cy');
  assert.ok(game.view().closed);
  game.keep();

  game.remove('Ben'); // clears the history
  assert.equal(game.view().canGoBack, true);
  game.back();
  assert.equal(current(game), 'Ana');
  assert.equal(game.view().final, true);
  assert.equal(game.view().canGoBack, false);
  assert.deepEqual(holders(game), { Mug: 'Cy', Lamp: 'Ana' });
  game.keep();
  assert.equal(game.phase, 'finished');

  for (const name of ['Ana', 'Cy']) game.remove(name);
  assert.equal(game.view().canGoBack, false);
  assert.throws(() => game.back(), GameError);
});

test('removing people during the final steal passes it on or ends the game', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  game.open('Mug');
  game.open('Socks');
  game.open('Lamp');
  game.remove('Ana');
  assert.equal(current(game), 'Ben');
  game.remove('Cy');
  assert.equal(game.phase, 'finished');

  const round = started({ Ana: 1, Ben: 2, Cy: 3 });
  for (const gift of ['Mug', 'Socks', 'Lamp']) round.open(gift);
  steal(round, 'Lamp');
  round.remove('Cy'); // the person choosing
  assert.equal(round.phase, 'finished');
});

test('gifts need a name, and turns need a game in progress', () => {
  const lobby = withCards({ Ana: 1 });
  assert.throws(() => lobby.open('Mug'), GameError);
  const game = started({ Ana: 1, Ben: 2 });
  for (const bad of ['', '  ', undefined, 'x'.repeat(41)]) assert.throws(() => game.open(bad), GameError);
  assert.throws(() => game.steal('nope'), GameError);
  assert.equal(game.history.length, 1);
});

test('back undoes each step, including who holds what', () => {
  const game = started({ Ana: 1, Ben: 2 });
  game.open('Mug');
  steal(game, 'Mug');
  game.open('Socks');
  assert.equal(game.view().final, true);
  game.keep();
  assert.equal(game.phase, 'finished');
  game.back();
  assert.equal(game.view().final, true);
  game.back();
  assert.equal(game.view().final, false);
  assert.equal(current(game), 'Ana');
  assert.deepEqual(holders(game), { Mug: 'Ben' });
  game.back();
  assert.equal(current(game), 'Ben');
  assert.deepEqual(holders(game), { Mug: 'Ana' });
  assert.equal(game.gifts[0].steals, 0);
  game.back();
  game.back();
  assert.equal(game.phase, 'lobby');
  assert.throws(() => game.back(), GameError);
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

test('removing someone takes their gift and passes on their turn', () => {
  const game = started({ Ana: 1, Ben: 2, Cy: 3 });
  game.open('Mug');
  steal(game, 'Mug');
  game.remove('Ana'); // robbed, and up now
  assert.equal(current(game), 'Cy');
  game.remove('Ben');
  assert.deepEqual(game.view().gifts, []);
  game.remove('Cy');
  assert.equal(game.phase, 'finished');
  assert.throws(() => game.back(), GameError);
});

test('there is a break every 20 turns, which hosts can change or skip', () => {
  let time = 1_000_000;
  const minute = 60_000;
  const game = new Game({}, undefined, () => time);
  for (let i = 0; i < 25; i += 1) game.join(`P${i}`);
  game.start();
  for (let i = 1; i < 20; i += 1) game.open(`Gift ${i}`);
  assert.equal(game.view().breakLeft, null);
  assert.throws(() => game.changeBreak(5), GameError);
  steal(game, 'Gift 1'); // a steal is a turn too, and the person robbed waits
  const robbed = current(game);
  assert.equal(game.view().breakLeft, 10 * minute);
  assert.throws(() => game.open('Early'), /break/);
  assert.throws(() => steal(game, 'Gift 2'), /break/);

  time += 4 * minute;
  assert.equal(game.view().breakLeft, 6 * minute);
  assert.equal(new Game(JSON.parse(JSON.stringify(game)), undefined, () => time).breakLeft, 6 * minute);
  game.changeBreak(15);
  assert.equal(game.view().breakLeft, 15 * minute);
  for (const bad of [-1, 61, NaN, '5', undefined]) assert.throws(() => game.changeBreak(bad), GameError);

  game.back(); // undoing the 20th turn cancels the break, and retaking it starts one
  assert.equal(game.view().breakLeft, null);
  steal(game, 'Gift 1');
  assert.equal(game.view().breakLeft, 10 * minute);
  time += 10 * minute; // it ends by itself
  assert.equal(game.view().breakLeft, null);
  assert.equal(current(game), robbed);
  game.open('Later');
  game.open('Last');
  assert.equal(game.view().breakLeft, null); // 22 turns

  game.back();
  game.back();
  game.back();
  game.open('Again');
  game.changeBreak(0);
  assert.equal(game.view().breakLeft, null);
  game.open('After skipping');
});

test('breaks keep coming, and a steal counts as a turn', () => {
  const game = new Game();
  for (let i = 0; i < 50; i += 1) game.join(`P${i}`);
  game.start();
  const breaks = [];
  for (let turn = 1; turn <= 45; turn += 1) {
    if (turn % 9 === 0) steal(game, `Gift ${turn - 1}`);
    else game.open(`Gift ${turn}`);
    if (game.view().breakLeft === null) continue;
    breaks.push(turn);
    game.changeBreak(0);
  }
  assert.deepEqual(breaks, [20, 40]);
});

test('there is no break when only the final steals are left', () => {
  const game = new Game();
  for (let i = 0; i < 20; i += 1) game.join(`P${i}`);
  game.start();
  for (let i = 0; i < 20; i += 1) game.open(`Gift ${i}`);
  assert.equal(game.view().final, true);
  assert.equal(game.view().breakLeft, null);
});

test('each game follows the rules chosen for it', () => {
  let time = 0;
  const rules = chooseRules({ maxSteals: 1, maxPlayers: 3, breakAfter: 2, breakMinutes: 5 });
  const game = new Game({ rules }, undefined, () => time);
  for (const name of ['Ana', 'Ben', 'Cy']) game.join(name);
  assert.match(game.view().closed, /full/);
  assert.throws(() => game.join('Di'), /full/);
  game.remove('Cy'); // makes room again
  assert.equal(game.view().closed, null);
  game.join('Di');

  game.start();
  game.open('Mug');
  steal(game, 'Mug');
  assert.equal(game.view().gifts[0].locked, true);
  assert.equal(game.view().breakLeft, 5 * 60_000);
  time += 5 * 60_000;
  assert.deepEqual(new Game(JSON.parse(JSON.stringify(game))).rules, rules);
  game.open('Hat');
  assert.throws(() => steal(game, 'Mug'), /stolen once/);
});

test('three steals can be allowed, and the break can be turned off', () => {
  const game = new Game({ rules: chooseRules({ maxSteals: 3, breakAfter: null }) });
  for (let i = 0; i < 30; i += 1) game.join(`P${i}`);
  game.start();
  for (let i = 0; i < 3; i += 1) {
    game.open(`Gift ${i}`);
    steal(game, 'Gift 0');
    assert.equal(game.view().gifts[0].locked, i === 2);
    if (i === 0) game.open('Other');
  }
  while (!game.view().final) {
    game.open('More');
    assert.equal(game.view().breakLeft, null);
  }
});

test('rules are checked, and default to the usual ones', () => {
  assert.deepEqual(chooseRules(undefined), DEFAULT_RULES);
  assert.deepEqual(new Game().rules, DEFAULT_RULES);
  for (const bad of [
    { maxSteals: 0 }, { maxSteals: 1.5 }, { maxSteals: null }, { maxSteals: '2' }, { maxPlayers: 1 },
    { maxPlayers: 501 }, { breakAfter: 0 }, { breakMinutes: 0 }, { breakMinutes: 61 },
  ]) assert.throws(() => chooseRules(bad), GameError, JSON.stringify(bad));
  assert.equal('extra' in chooseRules({ extra: 1 }), false);
});

test('the log follows the game, leaving out undone moves', () => {
  const game = started({ Ana: 1, Ben: 2 });
  const log = () => game.events.map((e) => [e.type, e.player, e.gift].filter(Boolean).join(' '));
  game.open('Mug');
  steal(game, 'Mug');
  game.join('Late');
  game.back(); // takes back the steal, but Late is still here
  assert.deepEqual(log(), ['start', 'open Ana Mug', 'join Late']);
  game.rename(game.gifts[0].id, 'Cup');
  game.open('Socks');
  game.open('Lamp');
  assert.equal(game.finishedAt, null);
  game.keep();
  assert.ok(game.finishedAt);
  game.back();
  assert.equal(game.finishedAt, null);
  steal(game, 'Socks');
  assert.deepEqual(log().slice(1), ['open Ana Cup', 'join Late', 'open Ben Socks', 'open Late Lamp', 'steal Ana Socks']);
  assert.equal(game.events.at(-1).swap, 'Cup');
  game.keep();
  game.remove('Late');
  assert.equal(log().at(-1), 'remove Late Lamp');
  game.back(); // no undo steps left, so back to the first person's choice
  assert.ok(!log().includes('keep Ben Cup'));
});

test('a saved game picks up where it left off', () => {
  const game = started({ Ana: 3, Ben: 9 });
  game.open('Mug');
  steal(game, 'Mug');
  const restored = new Game(JSON.parse(JSON.stringify(game)));
  assert.deepEqual(restored.view(), game.view());
  restored.back();
  assert.equal(current(restored), 'Ben');
});
