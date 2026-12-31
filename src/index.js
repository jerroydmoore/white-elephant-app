import { fileURLToPath } from 'node:url';
import { discordNotifier, userIds } from './discord.js';
import { lanAddress } from './network.js';
import { readLimits } from './requests.js';
import { createApp } from './server.js';
import { fileStore } from './store.js';

const port = Number(process.env.PORT ?? 3000);
const dataDir = process.env.DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url));
const publicUrl = process.env.PUBLIC_URL?.replace(/\/+$/, '');

// Looked up each time, so changing Wi-Fi networks updates the QR code.
const baseUrl = () => publicUrl ?? `http://${lanAddress() ?? 'localhost'}:${port}`;

// People can ask to host a game once the app has a Discord bot to pass that on.
const token = process.env.DISCORD_TOKEN;
const recipients = userIds(process.env.NOTIFY_USER_IDS);
const notify = token && recipients.length ? discordNotifier({ token, recipients }) : null;
if (!notify && (token || process.env.NOTIFY_USER_IDS)) {
  console.warn('Requests to host a game are off: they need both DISCORD_TOKEN and NOTIFY_USER_IDS (numbers, separated by commas).');
}

const { server, adminKey, listGames } = createApp({ store: fileStore(dataDir), baseUrl, notify, requestLimits: readLimits(process.env) });

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use. Try another one: PORT=${port + 1} npm start`);
  process.exit(1);
});

// Every change is already on disk, so there's nothing to finish first. Without
// this, `docker stop` would wait 10 seconds and then kill the app.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));

server.listen(port, () => {
  const base = baseUrl();
  const [latest] = listGames().filter(({ phase }) => phase !== 'finished');
  console.log(`
  White Elephant is running.

  Admin, to create games and see past ones (keep this link to yourself):
    ${base}/admin#${adminKey}

  Guests, to enter a game code:
    ${base}/
`);
  if (latest) {
    console.log(`  ${latest.name}, the latest game in progress:
    Big screen  ${base}/g/${latest.code}/spectate
    Hosts       ${base}/g/${latest.code}/#${latest.hostKey}
`);
  }
  if (!publicUrl && !lanAddress()) {
    console.warn('  No network found, so phones cannot join yet. Connect to Wi-Fi and restart the app.\n');
  }
});
