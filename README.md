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

The terminal prints an **admin link**. Open it and create a game, which gets its own
four-character code, such as `K7QM`. The app keeps every game, so you can look back at
past ones.

| Screen    | Address            | What it's for                                                           |
| --------- | ------------------ | ----------------------------------------------------------------------- |
| Landing   | `/`                | Type a game's code. The QR code skips this.                             |
| Player    | `/g/K7QM/`         | Join, see your card and how many people are ahead. The QR code opens this. |
| Spectate  | `/g/K7QM/spectate` | For a TV or laptop: the QR code, who's up, who's next, and adding people without a phone. |
| History   | `/g/K7QM/history`  | Who got what, and every turn, numbered, with its time.                             |
| Host a game | `/host-a-game`   | Ask to host. Only open once you've [set it up](#letting-other-people-host). |
| Admin     | `/admin`           | Create, rename and delete games. Needs the full link, with the admin key. |

Hosts use the player screen too, with turn controls added. Opening a game's host link once,
`/g/K7QM/#key`, turns the controls on for that phone and that game. After that they also
appear when the host scans the ordinary QR code. The admin page links to it as **Host**.

You can have as many hosts as you like, and they all share the game's one key. To add one, open **Host tools** on a host's
screen and choose **Invite another host**, then have them scan the code. Hosts can
join the game or just run it. If two people record the same turn, only the first counts.

Phones must be on the same Wi-Fi as the computer running the app, and the computer
has to stay awake. If phones can't connect, allow Node through the firewall, and
avoid guest networks that keep devices apart.

## The rules

The player and spectate screens show these until the game is over. The wording is in `rulesText` in `public/common.js`.

- On your turn, open a new gift or steal one from someone else.
- If your gift is stolen, you go next, but you can't steal it straight back.
- A gift can only be stolen twice, unless you choose another limit.
- After the last turn, the first player can steal or keep. Anyone robbed then chooses
  too, until someone keeps.

You choose these when you create a game, on the admin page:

| Rule                           | Default  | Choices                                  |
| ------------------------------ | -------- | ---------------------------------------- |
| Steals before a gift is locked | 2        | 1 to 10                                  |
| Player limit                   | No limit | 2 to 500                                 |
| Breaks                         | Every 20 turns, for 10 minutes | Off, or every 1 to 500 turns, for 1 to 60 minutes |

They can't be changed once the game is created. When a game with a player limit is full,
the QR code goes away and nobody else can join, unless a host removes someone. The
defaults are at the top of `src/game.js`.

## Taking a turn

The current player gets two choices on their phone: open a new gift and type in what
it is, or steal one from the list. Any host can fill this in for them instead. Either
way, the game moves on by itself.

After a steal, the person who lost their gift goes next, and then the order carries on.
Gifts that have reached the steal limit aren't offered.

Final steals are swaps, so everybody still has a gift: the person robbed gets the thief's
old one, then can steal from someone else (not the same gift straight back) or keep it.
The game is over when someone keeps their gift or there's nothing left they could take.

To fix a typo, a host can press **Edit** next to the gift, in the list of gifts. This
works at any time, even after the game is over.

After the game is over, **Undo game over** takes back the last move so play can carry on.

**Back** undoes the last step, gifts
included. Removing a player also removes any gift they hold, and clears the undo steps.

The spectate screen lists the players until the game starts, then the gifts and who has
them. The text resizes so the whole list fits without scrolling. Players see the gifts
under the rules. Each 🔥 marks a time that gift was stolen, and gifts
that can't be stolen again are grayed out.

When the game is over, both screens show its stats in place of the rules: how many people
played, who stole and was robbed the most, and how long it took. Games imported from
`game.json` have no times, so they leave that out. Each person's own counts appear too:
"Ana 🥷 2 😭 1" means Ana stole twice and was robbed once.

## Breaks

The game stops for a break every 20 turns, or however many you chose, with a countdown on every screen. Nobody can take
a turn until it ends, and then the game carries on by itself. Hosts can press **Skip break**,
or **Change timer** to set how many minutes are left. There's no break
if all the regular turns are done by then.

## Letting other people host

Anyone can ask to host a game, and you decide. It's off until the app has a Discord bot to
send you the requests: set `DISCORD_TOKEN` and `NOTIFY_USER_IDS` (see [Settings](#settings)).
The bot has to share a server with everyone on that list.

1. **Host a game** appears on the landing page. People give their email, the game's name and
   rules, and an optional message. They have to choose a player limit.
2. Everyone on the list gets a direct message with a review link. The page it opens shows
   the request, and lets you change the settings before choosing **Approve** or **Decline**.
3. Approving creates the game and shows its host link, with a button that opens an email to
   them, already written. Nothing is sent by itself, whether you approve or decline.

The link lets them run that one game. They don't get the admin page, and have to ask again
for another game.

Requests aren't saved. Everything is inside the review link, which is signed, works for 30
days, and needs no admin key, so don't forward it. Opening it again after approving shows
the same invite. If you replace the admin key, links already sent stop working.

Each network can send one request a day, and everyone together 25. Change that with
`REQUESTS_PER_NETWORK` and `REQUESTS_TOTAL`. The count is kept in memory, so restarting the app
resets it.

## How the order works

- Aces go first and kings last. Equal ranks go clubs, diamonds, hearts, spades.
- The order stays secret. Everyone sees the current player and their card, but other
  cards are never sent to anyone else's screen. Only the spectate and host screens
  name who's next.
- Each card is dealt once. A second deck opens if the first runs out.
- The QR code stays up during the game. Anyone who joins late draws a card that's
  still to come, so they never miss their turn.
- Someone who joins while the first player is still deciding on the final steal takes
  their turn first. Joining closes once that first steal is made, or the game is over.

## Saved games

Everything is plain JSON in the data folder, so restarting the app picks up where you
left off:

| File                       | What it holds                                                  |
| -------------------------- | -------------------------------------------------------------- |
| `games/K7QM.json`          | One game: its players, gifts, moves and host key               |
| `games/deleted/`           | Deleted games. To restore one, move it back and restart the app. |
| `admin.json`               | The admin key. To replace the key, delete this file and restart. |

A day after a game ends it's archived: it can't be undone any more, but hosts can still
fix typos in gift names. That drops the undo steps, which are most of a game's size.

Earlier versions kept a single game in `game.json`. If that file is there when the app
starts, it's imported as a game called "First game" and renamed to `game.json.imported`.
Old links and phones carry on working. Its history is worked out from the undo steps, so
it has no times, and starts partway through if someone was removed during the game.

## Settings

| Variable     | Default               | Use                                              |
| ------------ | --------------------- | ------------------------------------------------ |
| `PORT`       | `3000`                | Port to listen on                                |
| `PUBLIC_URL` | your computer's Wi-Fi address | Address for the QR code, if you host it online |
| `DATA_DIR`   | `data`                | Folder for the saved games                       |
| `DISCORD_TOKEN` | none               | Token of the Discord bot that sends you requests to host |
| `NOTIFY_USER_IDS` | none             | Discord user IDs to message, separated by commas |
| `REQUESTS_PER_NETWORK` | `1`         | Requests to host that one network can send in a day |
| `REQUESTS_TOTAL` | `25`              | Requests to host allowed in a day, from everyone together |

## Hosting it online

```bash
docker build -t white-elephant .
docker run -p 3000:3000 -v white-elephant:/data -e PUBLIC_URL=https://example.com/party white-elephant
```

Games are saved in `/data`, and the admin link is printed in the container's log. To
serve the app under a sub-path, have the proxy strip the prefix and redirect the bare
path to one ending in a slash (`/party` to `/party/`), because the pages use relative
links. Anyone with a game's code can join it and see its history, so share it only with
your guests.

## Development

```bash
npm run dev   # restart on changes
npm test
```

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/),
for example `feat: add a turn timer` or `fix: keep the QR code visible on small screens`.
