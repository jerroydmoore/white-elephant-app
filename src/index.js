import { fileURLToPath } from 'node:url';
import { lanAddress } from './network.js';
import { createApp } from './server.js';
import { fileStore } from './store.js';

const port = Number(process.env.PORT ?? 3000);
const dataFile = process.env.DATA_FILE ?? fileURLToPath(new URL('../data/game.json', import.meta.url));
const publicUrl = process.env.PUBLIC_URL?.replace(/\/+$/, '');

// Looked up each time, so changing Wi-Fi networks updates the QR code.
const joinUrl = () => publicUrl ?? `http://${lanAddress() ?? 'localhost'}:${port}`;

const { server, hostKey } = createApp({ store: fileStore(dataFile), joinUrl });

server.on('error', (error) => {
  if (error.code !== 'EADDRINUSE') throw error;
  console.error(`Port ${port} is already in use. Try another one: PORT=${port + 1} npm start`);
  process.exit(1);
});

// Every change is already on disk, so there's nothing to finish first. Without
// this, `docker stop` would wait 10 seconds and then kill the app.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));

server.listen(port, () => {
  const base = joinUrl();
  console.log(`
  White Elephant is running.

  Big screen, with the QR code guests scan:
    ${base}/spectate

  Hosts, who can play and also run the turns (share only with hosts):
    ${base}/host#${hostKey}

  Players:
    ${base}
`);
  if (!publicUrl && !lanAddress()) {
    console.warn('  No network found, so phones cannot join yet. Connect to Wi-Fi and restart the app.\n');
  }
});
