# White Elephant

Runs the turn order for a white elephant gift exchange. Guests scan a QR code,
draw a playing card, and see how many people are ahead of them. The card is their
place in line.

## Run it

Needs Node 18 or newer.

```bash
npm install
npm start
```

The terminal prints two links:

- **Host screen**: open it on a laptop or TV. It shows the QR code, who's up
  and their card, who's next, the rules, everyone's names, and the turn controls. The link contains your host key, so don't share it.
- **Guest link**: what the QR code points to.

Phones must be on the same Wi-Fi as the computer running the app, and the computer
has to stay awake. If phones can't connect, allow Node through the firewall, and
avoid guest networks that keep devices apart.

## The rules

Both screens always show these. To change them, edit `RULES` in `public/common.js`.

- On your turn, open a new gift or steal one from someone else.
- A gift can only be stolen twice.

## How the order works

- Aces go first and kings last. Equal ranks go clubs, diamonds, hearts, spades.
- The order stays secret, apart from the host screen naming who's next. Everyone sees the current player and their card, but
  other cards are never sent to anyone else's screen, including the host's. Names
  are listed alphabetically.
- Each card is dealt once. A second deck opens if the first runs out.
- The QR code stays up during the game. Anyone who joins late draws a card that's
  still to come, so they never miss their turn.
- If someone joins after the last turn, they're up next.

The game is saved in `data/game.json`, so restarting the app picks up where you
left off. **New game** on the host screen clears it.

## Settings

| Variable     | Default               | Use                                              |
| ------------ | --------------------- | ------------------------------------------------ |
| `PORT`       | `3000`                | Port to listen on                                |
| `PUBLIC_URL` | your computer's Wi-Fi address | Address for the QR code, if you host it online |
| `DATA_FILE`  | `data/game.json`      | Where the game is saved                          |

## Development

```bash
npm run dev   # restart on changes
npm test
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/),
for example `feat: add a turn timer` or `fix: keep the QR code visible on small screens`.
