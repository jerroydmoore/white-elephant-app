import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Everything the app keeps, as plain JSON files:
 *   admin.json              the admin key
 *   games/<code>.json       one per game, so trouble with one can't affect another
 *   games/deleted/          deleted games, in case one is wanted back
 *   game.json               from before there were several games; see import.js
 */
export function fileStore(folder) {
  const games = join(folder, 'games');
  const deleted = join(games, 'deleted');
  const adminFile = join(folder, 'admin.json');
  const oldFile = join(folder, 'game.json');
  const fileFor = (code) => join(games, `${code}.json`);
  mkdirSync(deleted, { recursive: true });

  return {
    adminKey() {
      if (existsSync(adminFile)) return read(adminFile).adminKey;
      const adminKey = randomBytes(9).toString('base64url');
      write(adminFile, { adminKey });
      return adminKey;
    },
    /** Every game that can be read. A damaged file is reported and left alone. */
    loadAll() {
      const found = [];
      for (const file of readdirSync(games)) {
        if (!/^[A-Z0-9]+\.json$/.test(file)) continue;
        try {
          found.push({ ...read(join(games, file)), code: file.slice(0, -'.json'.length) });
        } catch (error) {
          console.error(`Skipping a game that can't be read. ${error.message}`);
        }
      }
      return found;
    },
    has: (code) => existsSync(fileFor(code)),
    save: (record) => write(fileFor(record.code), record),
    remove(code) {
      renameSync(fileFor(code), unusedName(join(deleted, code), '.json'));
    },
    loadOld: () => (existsSync(oldFile) ? read(oldFile) : null),
    retireOld() {
      const name = unusedName(`${oldFile}.imported`);
      renameSync(oldFile, name);
      return name;
    },
  };
}

function read(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read ${path}: ${error.message}`);
  }
}

// Written beside the original and then swapped in, so a crash can't leave half a file.
function write(path, data) {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(temporary, path);
}

function unusedName(base, extension = '') {
  let path = base + extension;
  for (let n = 2; existsSync(path); n += 1) path = `${base}-${n}${extension}`;
  return path;
}
