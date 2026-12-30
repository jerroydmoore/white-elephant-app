import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Keeps the game in a JSON file so a restart mid-party loses nothing. */
export function fileStore(path) {
  return {
    load() {
      try {
        return JSON.parse(readFileSync(path, 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return {};
        throw new Error(`Could not read the saved game at ${path}: ${error.message}`);
      }
    },
    save(data) {
      mkdirSync(dirname(path), { recursive: true });
      const temporary = `${path}.tmp`;
      writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
      renameSync(temporary, path);
    },
  };
}
