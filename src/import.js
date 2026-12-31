import { Game } from './game.js';

/**
 * Turns the single game.json of earlier versions ({ hostKey, game }) into a game
 * record. Moves weren't logged back then, but every undo step holds the gifts as they
 * were before a move, so comparing each with the next shows what happened.
 */
export function importOldGame(old, { code, name }) {
  const saved = old.game ?? {};
  const events = rebuildEvents(saved);
  const game = new Game({ ...saved, events });
  if (game.phase === 'finished') game.archive();
  return restoreThefts({ code, name, hostKey: old.hostKey, createdAt: null, imported: true, game });
}

/**
 * Early versions didn't count steals per person, and a later one then saved an empty
 * count. When an imported game has all its moves, they give the real numbers. Games
 * imported before this was fixed are put right when they're loaded.
 */
export function restoreThefts(record) {
  const { imported, game } = record;
  if (imported && !game.events.some(({ type }) => type === 'gap')) {
    game.thefts = countThefts(game.events, game.players);
  }
  return record;
}

/** Throws unless the record holds the same people, cards and gifts as the old file. */
export function checkImport(old, record) {
  const facts = ({ phase, turn = null, players = [], gifts = [] }) =>
    JSON.stringify([phase, turn, players, gifts.map(({ id, name, holderId, steals }) => [id, name, holderId, steals])]);
  if (record?.hostKey !== old.hostKey || facts(record.game) !== facts(new Game(old.game))) {
    throw new Error("The imported game doesn't match game.json, so game.json was left in place.");
  }
}

function rebuildEvents({ players = [], history = [], ...last }) {
  const steps = [...history, last];
  const nameOf = (id) => players.find((p) => p.id === id)?.name;
  const giftIn = (step, gift) => step.gifts.find((g) => g.id === gift.id);
  const events = [];
  // Removing someone cleared the undo steps, so the story may start partway through.
  if (steps[0].phase && steps[0].phase !== 'lobby') events.push({ type: 'gap', at: null });

  for (let i = 1; i < steps.length; i += 1) {
    const [before, after] = [steps[i - 1], steps[i]];
    const opened = after.gifts.find((g) => !giftIn(before, g));
    const stolen = after.gifts.find((g) => giftIn(before, g) && g.steals > giftIn(before, g).steals);
    if (before.phase === 'lobby') {
      events.push({ type: 'start', at: null });
    } else if (opened) {
      events.push({ type: 'open', at: null, player: nameOf(opened.holderId), gift: opened.name, giftId: opened.id });
    } else if (stolen) {
      const given = before.final === 'now' ? before.gifts.find((g) => g.holderId === stolen.holderId) : null;
      events.push({
        type: 'steal',
        at: null,
        player: nameOf(stolen.holderId),
        from: nameOf(giftIn(before, stolen).holderId),
        gift: stolen.name,
        giftId: stolen.id,
        ...(given && { swap: given.name, swapId: given.id }),
      });
    } else {
      const keeper = new Game({ ...before, players }).current;
      const gift = before.gifts.find((g) => g.holderId === keeper?.id);
      events.push({ type: 'keep', at: null, player: keeper?.name, gift: gift?.name, giftId: gift?.id });
    }
  }
  return events;
}

function countThefts(events, players) {
  const thefts = {};
  for (const { type, player } of events) {
    const id = type === 'steal' && players.find((p) => p.name === player)?.id;
    if (id) thefts[id] = (thefts[id] ?? 0) + 1;
  }
  return thefts;
}
